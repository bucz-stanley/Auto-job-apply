/**
 * The Experience and Education sections of a form that adds entries one at a time (SmartRecruiters):
 * each of the profile's jobs and degrees is added with the section's Add button, typed in, saved, and
 * read back from the saved entry. Only the profile's own words and dates are typed. An entry the board
 * will not save is cancelled and reported, never guessed at. The board's "autocomplete from your
 * resume" box is not used: it writes the form again from what it reads, and reads it wrongly.
 */
import { BROWSER, FORM } from "../config.js";
import type { Job } from "../jobs/normalize.js";
import type { Profile } from "../profile/schema.js";
import { Page, sleep } from "./cdp.js";
import type { FieldReport } from "./report.js";
import { inFront, trace, type Point } from "./session.js";

export type Section = "experience" | "education";
type Typed = { part: string; text: string; choose?: boolean };
export type Entry = { section: Section; label: string; typed: Typed[]; current: boolean; to: string | null; expect: string[] };

const month = (year: number, m: number) => `${year}-${String(m).padStart(2, "0")}`;
/** "2020-08" from "2020-08", "2020-08-01" or "08/2020"; null for "present" or anything that names no month. */
export function yearMonth(s: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})/.exec(s.trim());
  if (iso) return month(Number(iso[1]), Number(iso[2]));
  const us = /^(\d{1,2})\/(\d{4})$/.exec(s.trim());
  return us ? month(Number(us[2]), Number(us[1])) : null;
}

/** The entries the profile gives, newest first as the profile lists them, each with what is typed into which box. */
export function profileEntries(profile: Profile): Entry[] {
  const jobs = profile.experience.slice(0, FORM.entries.maxExperience).flatMap((x): Entry[] => {
    const from = yearMonth(x.start);
    const to = x.current ? null : yearMonth(x.end);
    if (!from || (!x.current && !to)) return [];
    const typed: Typed[] = [
      { part: "title", text: x.title, choose: true },
      { part: "company", text: x.company, choose: true },
      ...(x.bullets.length ? [{ part: "description", text: x.bullets.map((b) => `- ${b}`).join("\n") }] : []),
      { part: "from", text: from },
    ];
    return [{ section: "experience", label: `${x.title}, ${x.company}`, typed, current: x.current, to, expect: [x.title, from.slice(0, 4)] }];
  });
  const degrees = profile.education.slice(0, FORM.entries.maxEducation).map((e): Entry => {
    const current = e.status === "in_progress";
    const from = month(e.startYear, e.startMonth);
    return {
      section: "education",
      label: `${e.degree} ${e.field}, ${e.school}`,
      typed: [
        { part: "institution", text: e.school, choose: true },
        { part: "major", text: e.field },
        { part: "degree", text: e.degree },
        { part: "from", text: from },
      ],
      current,
      to: current ? null : month(e.gradYear, e.gradMonth),
      expect: [e.school, String(e.startYear)],
    };
  });
  return [...jobs, ...degrees];
}

const click = (page: Page, p: Point) => inFront(page, () => page.click(p.x, p.y));

async function until<T>(ms: number, read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (const deadline = Date.now() + ms; !ok(v) && Date.now() < deadline; v = await read()) await sleep(BROWSER.pollMs);
  return v;
}

/** Types `text` into one box of the open entry, replacing what it held. A date box is closed with Enter, which is when its picker takes the month. */
async function typeInto(page: Page, section: Section, t: Typed): Promise<string | null> {
  const p = await page.awj<Point>("entryPartPoint", section, t.part);
  if (!p.ok) return `no ${t.part} box`;
  await inFront(page, async () => {
    await page.click(p.x, p.y);
    await sleep(BROWSER.pollMs);
    await page.awj("entrySelect", section, t.part);
    await page.key("Backspace");
    await page.type(t.text);
  });
  if (t.choose) {
    // A box with suggestions keeps only a suggestion that was picked; the one with the same words is clicked.
    const o = await until(FORM.entries.optionMs, () => page.awj<Point>("entryOptionPoint", section, t.part, t.text), (x) => x.ok);
    if (!o.ok) return `${t.part}: the board offered no suggestion that reads "${t.text}"`;
    await click(page, o);
  } else if (t.part === "from" || t.part === "to") {
    await inFront(page, async () => {
      await page.key("Enter");
      await sleep(BROWSER.pollMs);
      await page.key("Escape");
    });
  }
  await sleep(BROWSER.pollMs);
  const shown = (await page.awj<Record<string, string | null> | null>("entryValues", section))?.[t.part] ?? "";
  const fine = t.part === "from" || t.part === "to" ? (shown ?? "").startsWith(t.text) : (shown ?? "").replace(/\s+/g, " ").trim() === t.text.replace(/\s+/g, " ").trim();
  return fine ? null : `${t.part} shows "${(shown ?? "").slice(0, 40)}"`;
}

/** Adds one entry and saves it. Returns why it was not saved, or null; an entry that was not saved is cancelled. */
async function addOne(page: Page, e: Entry): Promise<string | null> {
  const add = await page.awj<Point>("entryAddPoint", e.section);
  if (!add.ok) return "no Add button";
  await click(page, add);
  if (!(await until(FORM.entries.openMs, () => page.awj<boolean>("entryOpen", e.section), Boolean))) return "the entry did not open";
  let why: string | null = null;
  for (const t of e.typed) {
    const t0 = Date.now();
    why = await typeInto(page, e.section, t);
    trace(`  ${e.section} ${t.part}: ${why ?? "ok"} ${Date.now() - t0}ms`);
    if (why) break;
  }
  if (!why && e.current) {
    const box = await page.awj<Point>("entryPartPoint", e.section, "current");
    if (box.ok) await click(page, box);
    const ticked = (await page.awj<Record<string, string | null> | null>("entryValues", e.section))?.current === "true";
    if (!ticked) why = "the current box did not stay ticked";
  }
  if (!why && e.to) why = await typeInto(page, e.section, { part: "to", text: e.to });
  if (!why) {
    const save = await page.awj<Point>("entryPartPoint", e.section, "save");
    if (!save.ok) why = "no Save button";
    else {
      await click(page, save);
      const open = await until(FORM.entries.saveMs, () => page.awj<boolean>("entryOpen", e.section), (x) => !x);
      if (open) why = `not saved: ${(await page.awj<string[]>("entryErrors", e.section)).join("; ") || "the entry stayed open"}`;
    }
  }
  if (why && (await page.awj<boolean>("entryOpen", e.section))) {
    const cancel = await page.awj<Point>("entryPartPoint", e.section, "cancel");
    if (cancel.ok) await click(page, cancel);
    await until(FORM.entries.saveMs, () => page.awj<boolean>("entryOpen", e.section), (x) => !x);
  }
  return why;
}

/**
 * Adds the profile's jobs and degrees to a form that takes them as entries. A section that already
 * holds entries (a draft the board kept) is left as it is. Every entry comes back as a line of the
 * report: the saved entry's own words, or why it was not added.
 */
export async function addProfileEntries(page: Page, profile: Profile, job: Job): Promise<FieldReport[]> {
  if (!FORM.entries.ats.includes(job.ats)) return [];
  const out: FieldReport[] = [];
  const entries = profileEntries(profile);
  for (const section of ["experience", "education"] as const) {
    const mine = entries.filter((e) => e.section === section);
    if (!mine.length) continue;
    // A form without the section (a board that leaves it out) has no Add button for it.
    if (!(await page.awj<Point>("entryAddPoint", section)).ok) continue;
    const before = await page.awj<string[]>("entryCards", section);
    if (before.length) {
      out.push({ label: section === "experience" ? "Experience" : "Education", required: false, action: "skip", shown: `${before.length} entr${before.length === 1 ? "y" : "ies"} already on the form`, note: "kept as the form had them" });
      continue;
    }
    for (const e of mine) {
      const why = await addOne(page, e);
      const cards = await page.awj<string[]>("entryCards", section);
      const card = cards.find((c) => e.expect.every((w) => c.toLowerCase().includes(w.toLowerCase())));
      const label = `${section === "experience" ? "Experience" : "Education"}: ${e.label}`;
      if (!why && card) out.push({ label, required: false, action: "fill", shown: card.slice(0, 160), note: "added from your profile" });
      else out.push({ label, required: false, action: "failed", shown: "", note: why ?? "saved, but the saved entry does not read as the profile says" });
      trace(`${job.company}: ${label.slice(0, 60)} ${why ?? (card ? "added" : "not found after saving")}`);
    }
  }
  return out;
}
