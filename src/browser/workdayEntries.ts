/**
 * Workday's Work Experience and Education sections. The section's Add button (Add Another once one is
 * there) draws a block of boxes on the page itself, headed "Work Experience 1" or "Education 1". Each of
 * the profile's jobs and degrees gets a block, typed from the profile's own words and dates, and every box
 * is read back. A block that does not take what it is given is deleted again and reported, never left
 * half filled. The Degree list is a choice among the form's options, so JEV says which option names the
 * profile's degree; nothing else here is decided. A Field of Study list that does not hold the profile's
 * words is left empty where the form allows it, and the entry kept. A section that already holds entries (a draft Workday
 * kept from an earlier visit) is left as it is.
 */
import { BROWSER, FORM } from "../config.js";
import type { JevClient } from "../jev/client.js";
import { choice } from "../jev/questions.js";
import type { Job } from "../jobs/normalize.js";
import type { Profile } from "../profile/schema.js";
import { sleep, type Page } from "./cdp.js";
import { readOptions } from "./dropdowns.js";
import { yearMonth } from "./entries.js";
import { applyFills } from "./fill.js";
import type { Failure, FieldReport, Fill } from "./report.js";
import { inFront, shownValues, trace, type Point } from "./session.js";

export type Section = "experience" | "education";
type YM = { year: number; month: number };
type TextPart = "title" | "company" | "location" | "description" | "school" | "field" | "gpa";
type Box = { sel: string; kind: "text" | "textarea" | "checkbox" | "combobox"; required: boolean };
type DateBox = { kind: "date"; month: string | null; year: string; required: boolean };
export type Parts = Partial<Record<TextPart | "degree" | "current", Box> & Record<"from" | "to", DateBox>>;

export type Block = {
  section: Section;
  /** How the report names the entry: "Senior Chemist, Acme" or "Ph.D. Chemistry, State University". */
  label: string;
  text: Partial<Record<TextPart, string>>;
  /** The GPA is typed only where the profile says to volunteer it, or where the form will not go on without it. */
  gpaVolunteer: boolean;
  /** The profile's degree, matched to one option of the form's Degree list. */
  degree: string | null;
  current: boolean;
  from: YM;
  to: YM | null;
};

/** Picks the option of a Degree list that names the block's degree, or null when none does. */
export type ChooseDegree = (block: Block, options: string[]) => Promise<string | null>;

const ym = (s: string | null): YM | null => {
  const m = s ? /^(\d{4})-(\d{2})$/.exec(s) : null;
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
};

/** The blocks the profile gives, in the profile's order: its jobs, then its degrees. */
export function workdayBlocks(profile: Profile): Block[] {
  const jobs = profile.experience.slice(0, FORM.entries.maxExperience).flatMap((x): Block[] => {
    const from = ym(yearMonth(x.start));
    const to = x.current ? null : ym(yearMonth(x.end));
    if (!from || (!x.current && !to)) return [];
    const text: Block["text"] = { title: x.title, company: x.company };
    if (x.location) text.location = x.location;
    if (x.bullets.length) text.description = x.bullets.map((b) => `- ${b}`).join("\n");
    return [{ section: "experience", label: `${x.title}, ${x.company}`, text, gpaVolunteer: false, degree: null, current: x.current, from, to }];
  });
  const degrees = profile.education.slice(0, FORM.entries.maxEducation).map((e): Block => {
    const text: Block["text"] = { school: e.school, field: e.field };
    if (e.gpa?.cumulative !== undefined) text.gpa = e.gpa.cumulative.toFixed(2);
    return {
      section: "education",
      label: `${e.degree} ${e.field}, ${e.school}`,
      text,
      gpaVolunteer: !!e.gpa?.volunteer,
      degree: e.degree,
      current: false,
      from: { year: e.startYear, month: e.startMonth },
      // A degree in progress has its expected end, which is what Workday's "To (Actual or Expected)" asks for.
      to: { year: e.gradYear, month: e.gradMonth },
    };
  });
  return [...jobs, ...degrees];
}

/** JEV says which option of the form's Degree list names the profile's degree. Below the confidence the code asks for, none is picked. */
export function degreeChooser(jev: JevClient): ChooseDegree {
  return async (block, options) => {
    const usable = [...new Set(options.map((o) => o.trim()))].filter((o) => o && !/^(select one|select|none)$/i.test(o));
    if (!usable.length || !block.degree) return null;
    const criteria: Record<string, string> = Object.fromEntries(usable.map((o, i) => [`option_${i}`, `The candidate's degree is of the kind the option "${o}" names.`]));
    criteria.none = "None of the options names the kind of degree the candidate holds.";
    const answers = await jev.decide(
      { degree: block.degree, field: block.text.field ?? "" },
      { degree: choice("Which option of an application form's Degree list names the kind of degree the candidate holds. A doctorate (Ph.D.) is not a master's degree, and a master's degree is not a bachelor's degree.", criteria) },
      `workday-degree:${block.degree}`,
    );
    const a = answers.degree;
    if (!a || a.type !== "choice" || a.choice === "none" || a.confidence < FORM.panels.degreeConfidence) return null;
    return usable[Number(a.choice.replace(/^option_/, ""))] ?? null;
  };
}

const click = (page: Page, p: Point) => inFront(page, () => page.click(p.x, p.y));
const pad = (n: number) => String(n).padStart(2, "0");
const NAMES: Record<string, string> = { title: "Job Title", company: "Company", location: "Location", description: "Role Description", school: "School", field: "Field of Study", gpa: "GPA", degree: "Degree", current: "I currently work here", from: "From", to: "To" };

async function until<T>(ms: number, read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (const deadline = Date.now() + ms; !ok(v) && Date.now() < deadline; v = await read()) await sleep(BROWSER.pollMs);
  return v;
}

/** Types a month and year into a date's boxes as key presses, and reads them back. Returns why it did not take, or null. */
async function typeDate(page: Page, box: DateBox, when: YM): Promise<string | null> {
  for (const [sel, digits] of [[box.month, pad(when.month)], [box.year, String(when.year)]] as const) {
    if (!sel) continue;
    const p = await page.awj<Point>("point", sel);
    if (!p.ok) return "its box is not on the page";
    await inFront(page, async () => {
      await page.click(p.x, p.y);
      await sleep(BROWSER.pollMs);
      await page.typeDigits(digits);
    });
  }
  await inFront(page, () => page.key("Tab"));
  await sleep(BROWSER.pollMs);
  const month = box.month ? await page.awj<string>("wdDatePart", box.month) : null;
  const year = await page.awj<string>("wdDatePart", box.year);
  if (Number(year) !== when.year || (box.month && Number(month) !== when.month)) return `shows ${box.month ? `${month || "--"}/` : ""}${year || "----"} instead of ${box.month ? `${pad(when.month)}/` : ""}${when.year}`;
  return null;
}

/** Takes off whatever a list box holds, and says whether it is empty now. */
async function emptied(page: Page, sel: string): Promise<boolean> {
  for (let i = 0; i < FORM.maxListPicks * 2; i++) {
    const p = await page.awj<Point>("stalePill", sel, []);
    if (!p.ok) break;
    await click(page, p);
    await sleep(BROWSER.pollMs * 2);
  }
  return !((await shownValues(page, [sel]))[0] ?? "");
}

type Filled = { why: string | null; note: string | null };

/** Fills one block from the profile. Returns why it did not take, or null, and what was left blank on purpose. */
async function fillBlock(page: Page, profile: Profile, b: Block, parts: Parts, choose: ChooseDegree): Promise<Filled> {
  const why = (w: string): Filled => ({ why: w, note: null });
  const fills: Fill[] = [];
  const named = new Map<string, string>();
  // Field of Study is a fixed list on Workday, which may not hold the profile's words ("Chemical Biology").
  // Where the form lets it be empty it is filled last and on its own, so the rest of the entry is kept either way.
  const listed = parts.field?.kind === "combobox" && !parts.field.required ? parts.field : null;
  for (const [part, value] of Object.entries(b.text) as [TextPart, string][]) {
    const box = parts[part];
    if (!box || !value || (part === "field" && listed)) continue;
    if (part === "gpa" && !b.gpaVolunteer && !box.required) continue;
    fills.push({ selector: box.sel, kind: box.kind, value });
    named.set(box.sel, NAMES[part] ?? part);
  }
  if (parts.degree) {
    const options = await readOptions(page, parts.degree.sel);
    const picked = await choose(b, options);
    trace(`  degree "${b.degree}" -> ${picked ? `"${picked}"` : "no option"} of ${options.length}`);
    if (picked) {
      fills.push({ selector: parts.degree.sel, kind: "combobox", value: picked });
      named.set(parts.degree.sel, NAMES.degree ?? "Degree");
    } else if (parts.degree.required) return why(`no option of the form's Degree list names "${b.degree}"`);
  }
  if (b.current) {
    if (parts.current) {
      fills.push({ selector: parts.current.sel, kind: "checkbox", value: "true" });
      named.set(parts.current.sel, NAMES.current ?? "current");
    } else if (parts.to?.required) return why("the form wants an end date and has no box for a job you still hold");
  }
  // A box the form will not go on without, which the profile has nothing for, is the person's to answer.
  for (const [part, box] of Object.entries(parts) as [string, Box | DateBox][]) {
    if (!box.required || box.kind === "date" || box.kind === "checkbox") continue;
    if (!fills.some((f) => f.selector === (box as Box).sel)) return why(`the form asks for ${NAMES[part] ?? part}, which your profile does not give for this entry`);
  }
  const failed = await applyFills(page, fills, profile);
  if (failed.length) return why(failed.map((f) => `${named.get(f.selector) ?? "a box"}: ${f.why}`).join("; "));
  if (parts.from) {
    const off = await typeDate(page, parts.from, b.from);
    if (off) return why(`From ${off}`);
  } else if (b.section === "experience") return why("the entry has no From date box");
  if (b.to && parts.to) {
    const off = await typeDate(page, parts.to, b.to);
    if (off) return why(`To ${off}`);
  }
  if (listed && b.text.field) {
    const [miss] = await applyFills(page, [{ selector: listed.sel, kind: "combobox", value: b.text.field }], profile);
    if (miss) {
      const reason = miss.why.replace(/ among: .*$/s, "");
      // The list may have kept a near pick of its own: that is not the profile's word, so it is taken off.
      if (!(await emptied(page, listed.sel))) return why(`Field of Study: ${reason}, and the box could not be emptied again`);
      return { why: null, note: `Field of Study left blank: ${reason} on the form's list` };
    }
  }
  return { why: null, note: null };
}

/** The words of a filled block, read from the page, for the report. */
async function describe(page: Page, b: Block, parts: Parts): Promise<string> {
  const lead = b.section === "experience" ? [parts.title, parts.company] : [parts.school, parts.degree];
  const shown = (await shownValues(page, lead.filter((x): x is Box => !!x).map((x) => x.sel))).filter(Boolean);
  const read = async (box?: DateBox) => {
    if (!box) return "";
    const year = await page.awj<string>("wdDatePart", box.year);
    return box.month ? `${pad(Number(await page.awj<string>("wdDatePart", box.month)))}/${year}` : year;
  };
  const span = `${await read(parts.from)} to ${b.current ? "present" : await read(parts.to)}`;
  return `${shown.join(", ")}, ${span}`.slice(0, 160);
}

/** Adds one block and fills it. Returns why it was not added, or the block's words as the page shows them. */
async function addOne(page: Page, profile: Profile, b: Block, choose: ChooseDegree): Promise<{ why: string | null; shown: string; note: string | null }> {
  const before = await page.awj<{ blocks: number; add: Point }>("wdSection", b.section);
  if (!before.add.ok) return { why: "no Add button", shown: "", note: null };
  const index = before.blocks;
  const section = () => page.awj<{ blocks: number; add: Point }>("wdSection", b.section);
  await click(page, before.add);
  let after = await until(FORM.panels.addMs, section, (s) => s.blocks > index);
  if (after.blocks <= index && after.add.ok) {
    // A list left open by the entry before (Field of Study) takes the first click to close itself. One more click, on the button where it is now.
    trace(`  Add drew nothing, clicked once more`);
    await click(page, after.add);
    after = await until(FORM.panels.addMs, section, (s) => s.blocks > index);
  }
  if (after.blocks <= index) return { why: "Add drew no new entry", shown: "", note: null };
  // Two clicks that both took would draw two entries: the one too many is taken off again, and the run goes on with the first.
  if (after.blocks > index + 1) {
    const extra = await page.awj<Point>("wdDeletePoint", b.section, index + 1);
    if (extra.ok) await click(page, extra);
    if ((await until(FORM.panels.addMs, section, (s) => s.blocks <= index + 1)).blocks > index + 1) return { why: "Add drew two entries, and the second could not be deleted", shown: "", note: null };
  }
  await sleep(BROWSER.pollMs);
  const parts = await page.awj<Parts | null>("wdParts", b.section, index);
  const filled = parts ? await fillBlock(page, profile, b, parts, choose) : { why: "the new entry's boxes could not be told apart", note: null };
  const why = filled.why;
  if (!why && parts) return { why: null, shown: await describe(page, b, parts), note: filled.note };
  // A block left half filled would hold the page, or send what the profile does not say: it is taken off again.
  const del = await page.awj<Point>("wdDeletePoint", b.section, index);
  if (del.ok) {
    await click(page, del);
    await until(FORM.panels.addMs, () => page.awj<{ blocks: number; add: Point }>("wdSection", b.section), (s) => s.blocks <= index);
  }
  const left = (await page.awj<{ blocks: number; add: Point }>("wdSection", b.section)).blocks > index;
  return { why: left ? `${why}, and the entry could not be deleted` : why, shown: "", note: null };
}

/**
 * Adds the profile's jobs and degrees to the Work Experience and Education sections of the page the tab
 * shows, when it has them. Every entry comes back as a line of the report: its words as the page shows
 * them, or why it was not added. They are optional sections, so an entry that was not added does not hold the form.
 * A block that could not be deleted again does (`holds`): the page then holds an entry the profile did not fill.
 */
export async function addWorkdayEntries(page: Page, profile: Profile, job: Job, choose: ChooseDegree): Promise<{ reports: FieldReport[]; added: boolean; holds: Failure[] }> {
  const reports: FieldReport[] = [];
  const holds: Failure[] = [];
  let added = false;
  if (!FORM.panels.ats.includes(job.ats)) return { reports, added, holds };
  const all = workdayBlocks(profile);
  for (const section of ["experience", "education"] as const) {
    const mine = all.filter((b) => b.section === section);
    const name = section === "experience" ? "Work Experience" : "Education";
    const s = await page.awj<{ blocks: number; add: Point }>("wdSection", section);
    if (!mine.length || (!s.add.ok && !s.blocks)) continue;
    if (s.blocks) {
      reports.push({ label: name, required: false, action: "skip", shown: `${s.blocks} entr${s.blocks === 1 ? "y" : "ies"} already on the form`, note: "kept as the form had them" });
      continue;
    }
    for (const b of mine) {
      const t0 = Date.now();
      const { why, shown, note } = await addOne(page, profile, b, choose);
      const label = `${name}: ${b.label}`;
      trace(`${job.company}: ${label.slice(0, 60)} ${why ?? "added"}${note ? `; ${note}` : ""} ${Date.now() - t0}ms`);
      if (!why) added = true;
      const stuck = !!why && /could not be deleted/.test(why);
      if (stuck) holds.push({ selector: "form", why: `${label}: ${why}` });
      reports.push(why ? { label, required: stuck, action: "failed", shown: "", note: why } : { label, required: false, action: "fill", shown, note: note ? `added from your profile; ${note}` : "added from your profile" });
    }
  }
  return { reports, added, holds };
}
