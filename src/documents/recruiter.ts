/**
 * The recruiter resume: one column of real text, standard section names, a headline and a three-line
 * summary written for the job, skills grouped by what the job asks for, and the profile's own bullets
 * chosen and ordered for the posting (`select.ts`). It is printed on exactly the pages asked for:
 * the fitter (`fit.ts`) measures each render (`pdfLayout.ts`) and takes as much content and as much
 * air as the page count allows, within the spacing presets in `DOCUMENTS.recruiter`.
 *
 * The writer writes only the headline and the summary, from the profile's facts. Everything else is
 * the profile's own words. The whole page is held to `unsupportedClaims` and to the rules below
 * before it is printed; a headline or summary that fails twice is replaced by one built from the
 * profile, and a page that still fails is refused.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DOCUMENTS } from "../config.js";
import { candidateContext, contextFingerprint, runWriter, writerLabel } from "../answers/resolve.js";
import { jobContext } from "../answers/context.js";
import type { QueueEntry } from "../jobs/queue.js";
import type { Profile } from "../profile/schema.js";
import { hashOf } from "../util/cache.js";
import { displayName, phoneText, printPdf } from "./render.js";
import { jsonIn } from "./resumeLibrary.js";
import { renderTemplate, type View } from "./template.js";
import { unsupportedClaims, type Tailored } from "./tailor.js";
import { fitPages, type FitResult, type Measure, type Stretch } from "./fit.js";
import { markerColor, pageFill, pdfLayout, sectionBreaks } from "./pdfLayout.js";
import { buildPool, contentAt, emphasisFor, postingOf, publicationsOf, relevance, sentencesOf, stepsOf, type Content, type Emphasis, type Pool, type Posting, type SectionId } from "./select.js";

const R = DOCUMENTS.recruiter;

export type Pages = 1 | 2 | "auto";
export type Head = { headline: string; summary: string; source: "writer" | "profile"; covered: string[]; missing: string[] };
export type Density = { fontPt: number; lineHeight: number; marginIn: number; sectionGapPt: number; entryGapPt: number; bulletGapPt: number };

/** The template the recruiter resume prints through: a person's own copy under documents/templates/recruiter/ when there is one. */
export function recruiterTemplate(): string {
  const own = path.join(DOCUMENTS.templatesLocal, "recruiter", "resume.html");
  return existsSync(own) ? own : path.join(DOCUMENTS.templatesShipped, "recruiter", "resume.html");
}

/** The pages a job gets: the number asked for, or by the job's emphasis for "auto". */
export const pagesFor = (pages: Pages, emphasis: Emphasis): 1 | 2 => (pages === "auto" ? (R.pagesByEmphasis[emphasis] as 1 | 2) : pages);

// ------------------------------------------------------------------ the page

/** The spacing preset as CSS. Type is never set under the floor, whatever a preset says. */
export function densityCss(d: Density): string {
  const fs = Math.max(R.minFontPt, d.fontPt);
  return `@page { size: ${DOCUMENTS.paper.width}in ${DOCUMENTS.paper.height}in; margin: ${d.marginIn}in; } :root { --fs: ${fs}pt; --lh: ${d.lineHeight}; --sec: ${d.sectionGapPt}pt; --ent: ${d.entryGapPt}pt; --bul: ${d.bulletGapPt}pt; }`;
}

const contactItems = (profile: Profile): string[] => {
  const where = [profile.address.city, profile.address.regionCode || profile.address.region].filter(Boolean).join(", ");
  const links = Object.values(profile.links ?? {}).filter((v): v is string => typeof v === "string" && !!v).map((u) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""));
  return [profile.email, phoneText(profile), where, ...links].filter(Boolean);
};

/** Every key the template reads is set on every section and entry, so a block never picks up a value from an outer one. */
const section = (heading: string, part: Partial<{ isSummary: boolean; isSkills: boolean; isEntries: boolean; isEducation: boolean; isLines: boolean; isPubs: boolean; text: string; groups: unknown[]; entries: unknown[]; schools: unknown[]; lines: string[]; pubs: unknown[] }>) => ({
  heading,
  isSummary: false, isSkills: false, isEntries: false, isEducation: false, isLines: false, isPubs: false,
  text: "", groups: [], entries: [], schools: [], lines: [], pubs: [],
  ...part,
});

/**
 * The CSS for one measuring print and for added air. `marks` gives each section heading its own
 * marker colour (`pdfLayout.markerColor`), which looks black and moves nothing, so the print can be
 * read for where each section starts. `stretch` widens the section and job gaps of page one's
 * sections by the same amount each, so a page ended by a whole section is full to the foot.
 */
export function layoutCss(sections: Array<{ isEntries: boolean; entries: unknown[] }>, opts: { marks?: boolean; stretch?: Stretch | null; density: Density }): string {
  const css: string[] = [];
  if (opts.marks) sections.forEach((_, i) => css.push(`section:nth-of-type(${i + 1}) > h2 { color: ${markerColor(i + 1)} !important; }`));
  const st = opts.stretch;
  if (st && st.frac > 0 && st.sections > 0) {
    const k = Math.min(st.sections, sections.length);
    const jobGaps = sections.slice(0, k).reduce((n, s) => n + (s.isEntries ? (s.entries as Array<{ compact: boolean }>).filter((e) => !e.compact).length - 1 : 0), 0);
    const gaps = Math.max(0, k - 1) + Math.max(0, jobGaps);
    if (gaps > 0) {
      const printable = (DOCUMENTS.paper.height - 2 * opts.density.marginIn) * 72;
      const each = Math.min(R.stretchMaxGapPt, (st.frac * printable) / gaps);
      const pt = Math.round(each * 100) / 100;
      css.push(`section:nth-of-type(n+2):nth-of-type(-n+${k}) > h2 { margin-top: calc(var(--sec) + ${pt}pt); }`);
      css.push(`section:nth-of-type(-n+${k}) .entry:not(.first):not(.compact):not(.school) { margin-top: calc(var(--ent) + ${pt}pt); }`);
    }
  }
  return css.join(" ");
}

const entryView = (e: { role: { title: string; org: string; location: string; when: string }; bullets: string[] }, i: number, compact: boolean) => {
  // A one-line entry keeps to one line: the location goes before the line would wrap.
  const long = compact && `${e.role.title}, ${e.role.org}, ${e.role.location}`.length > R.compactLineChars;
  return { title: e.role.title, org: e.role.org, location: long ? "" : e.role.location, when: e.role.when, bullets: e.bullets, hasBullets: e.bullets.length > 0, compact, first: i === 0 };
};

/** Everything the recruiter template prints, in the order this job's emphasis puts the sections. */
export function recruiterView(profile: Profile, c: Content, head: Head, density: Density, layout: { marks?: boolean; stretch?: Stretch | null } = {}): View {
  const items = contactItems(profile);
  const H = R.headings;
  const build: Record<SectionId, () => ReturnType<typeof section> | null> = {
    summary: () => (head.summary ? section(H.summary, { isSummary: true, text: head.summary }) : null),
    skills: () => (c.skills.length ? section(H.skills, { isSkills: true, groups: c.skills.map((g) => ({ label: g.label, items: g.items.join(" · ") })) }) : null),
    experience: () => (c.main.length ? section(H.experience, { isEntries: true, entries: c.main.map((e, i) => entryView(e, i, false)) }) : null),
    additional: () => (c.additional.length ? section(H.additional, { isEntries: true, entries: c.additional.map((e, i) => entryView(e, i, true)) }) : null),
    projects: () => (c.projects.length ? section(H.projects, { isEntries: true, entries: c.projects.map((e, i) => entryView(e, i, false)) }) : null),
    education: () => (c.education.length ? section(H.education, { isEducation: true, schools: c.education.map((e, i) => ({ ...e, first: i === 0 })) }) : null),
    publications: () => (c.publications.length ? section(H.publications, { isPubs: true, pubs: c.publications.map((p) => ({ lead: p.lead, me: p.me, tail: p.tail, hasMe: !!p.me })) }) : null),
    honors: () => (c.extras.honors.length ? section(H.honors, { isLines: true, lines: c.extras.honors }) : null),
    presentations: () => (c.extras.presentations.length ? section(H.presentations, { isLines: true, lines: c.extras.presentations }) : null),
    training: () => (c.extras.training.length ? section(H.training, { isLines: true, lines: c.extras.training }) : null),
    service: () => (c.extras.service.length ? section(H.service, { isLines: true, lines: c.extras.service }) : null),
  };
  const order = R.sectionOrder[c.emphasis] as readonly SectionId[];
  const sections = order.map((id) => build[id]()).filter((s) => s !== null);
  return {
    name: displayName(profile),
    headline: head.headline,
    contact: items.join(" | "),
    contactItems: items.map((text, i) => ({ text, last: i === items.length - 1 })),
    style: `${densityCss(density)} ${layoutCss(sections, { ...layout, density })}`.trim(),
    sections,
  };
}

export const recruiterHtml = (profile: Profile, c: Content, head: Head, density: Density, template = readFileSync(recruiterTemplate(), "utf8"), layout: { marks?: boolean; stretch?: Stretch | null } = {}): string =>
  renderTemplate(template, recruiterView(profile, c, head, density, layout));

// ------------------------------------------------------------------ headline and summary

/** A headline and summary from the profile alone: the credential, the current role, and the profile's own summary sentences that speak to the job. */
export function profileHead(profile: Profile, pool: Pool, posting: Posting): Head {
  const degree = [...profile.education].sort((a, b) => b.gradYear - a.gradYear)[0];
  const credential = degree ? `${degree.degree} in ${degree.field}` : "";
  // The headline names tools and techniques, not soft skills.
  const top = pool.groups
    .filter((g) => g.id !== "communication")
    .slice(0, 2)
    .flatMap((g) => g.items.slice(0, 3))
    .map((i) => i.text)
    .filter((t) => t.length <= 26)
    .slice(0, 4);
  let headline = [credential, top.join(" · ")].filter(Boolean).join(" | ");
  while (headline.length > R.headlineMaxChars && top.length > 1) {
    top.pop();
    headline = [credential, top.join(" · ")].filter(Boolean).join(" | ");
  }
  const current = pool.main.find((r) => r.current);
  const lead = degree
    ? `${credential} (${degree.school}, ${degree.status === "in_progress" ? `expected ${degree.gradYear}` : degree.gradYear})${current ? `, now ${current.title} at ${current.org}` : ""}.`
    : current
      ? `${current.title} at ${current.org}.`
      : "";
  const skip = new RegExp(R.excludeSummary, "i");
  const forbidden = new RegExp(R.forbiddenClaims, "i");
  const aiWork = new RegExp(R.aiWorkWords, "i");
  const aiPosting = new RegExp(R.aiPosting, "i").test(posting.text);
  const own = sentencesOf(profile.summary)
    .filter((s) => !skip.test(s) && !forbidden.test(s) && (aiPosting || !aiWork.test(s)) && !(degree && s.includes(degree.degree)))
    .map((s, i) => ({ s, score: relevance(s, posting, pool.emphasis) - i * 0.01 }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.s);
  let summary = lead;
  for (const s of own) if (`${summary} ${s}`.trim().length <= R.summary.maxChars) summary = `${summary} ${s}`.trim();
  if (summary.length < R.summary.minChars) {
    const skills = pool.groups.flatMap((g) => g.items.slice(0, 2)).map((i) => i.text).slice(0, 6);
    if (skills.length) {
      const more = `Skilled in ${skills.slice(0, -1).join(", ")}${skills.length > 1 ? " and " : ""}${skills[skills.length - 1]}.`;
      if (`${summary} ${more}`.length <= R.summary.maxChars) summary = `${summary} ${more}`.trim();
    }
  }
  return { headline, summary, source: "profile", covered: pool.covered, missing: pool.missing };
}

const HEAD_SYSTEM = [
  "You write the headline and the summary at the top of one candidate's resume for one job posting. The rest of the resume is already chosen from the candidate's own words and is shown to you.",
  'Reply with one JSON object and nothing else: {"headline": string, "summary": string, "keywordsCovered": [string], "keywordsMissing": [string]}.',
  "",
  `headline: one line, at most ${R.headlineMaxChars} characters: the candidate's credential and the area of this posting in the posting's own words, for example "Ph.D. Chemist | Analytical Development, HPLC and LC-MS". Never present the posting's job title as a title the candidate holds.`,
  `summary: about three printed lines, ${R.summary.minChars} to ${R.summary.maxChars} characters, two or three sentences, no first person. It describes the candidate in general: the credential, the areas of expertise this posting needs, the techniques, instruments and tools the candidate works with, and the kinds of work they do well, in the posting's own words where the facts allow. It never recounts one project, experiment, result or incident (one impurity traced, one compound made, one dataset built, one paper): those belong in the experience bullets below it. No figures beyond years of experience or a count of publications.`,
  "",
  "Truth comes first.",
  "- Every number, tool, technique, title, employer, date and credential comes from the candidate's facts or the resume content shown. Never add one. A requirement of the posting that the facts do not support goes in keywordsMissing and is not mentioned.",
  "- Never state or imply GMP, GLP or other regulated-laboratory experience, or industry employment the facts do not show.",
  "- Publications: use each author position exactly as the facts give it. Never describe a paper as first author unless the facts say so, and never give a count of first-author papers the facts do not state.",
  "- Travel is not mentioned in the headline or the summary unless the posting makes travel a clear, central part of the job.",
  "- Contract work writing or grading material that trains or evaluates AI models is not a headline strength unless the posting is about AI models. Otherwise leave it out of the headline and the summary.",
  "- Plain words. No dashes used as punctuation, no semicolons, no exclamation marks, no stock phrases (passionate, results-driven, proven track record, dynamic, leverage, cutting-edge).",
].join("\n");

const HeadReply = z.object({
  headline: z.string().min(3).max(200),
  summary: z.string().min(40).max(1200),
  keywordsCovered: z.array(z.string()).default([]),
  keywordsMissing: z.array(z.string()).default([]),
});

/** What is wrong with a headline and summary, in words the writer can act on. Empty when they may print. */
export function headProblems(head: { headline: string; summary: string }, profile: Profile, posting: string, lengths = true): string[] {
  const bad: string[] = [];
  const both = `${head.headline}\n${head.summary}`;
  // Lengths are what the writer is held to; a summary built from the profile is as long as the profile's own sentences allow.
  if (lengths) {
    if (head.headline.length > R.headlineMaxChars) bad.push(`the headline is ${head.headline.length} characters; keep it under ${R.headlineMaxChars}`);
    if (head.summary.length > R.summary.maxChars) bad.push(`the summary is ${head.summary.length} characters; keep it under ${R.summary.maxChars} so it stays about three lines`);
    if (head.summary.length < R.summary.minChars) bad.push(`the summary is ${head.summary.length} characters; write at least ${R.summary.minChars}`);
  }
  if (/[\u2014\u2013]|\s-\s|\s--\s/.test(both)) bad.push("a dash used as punctuation");
  if (both.includes("!")) bad.push("an exclamation mark");
  if (both.includes(";")) bad.push("a semicolon");
  if (/\b(I|I'm|I've|my|me)\b/.test(head.summary)) bad.push("first person in the summary");
  if (new RegExp(R.forbiddenClaims, "i").test(both)) bad.push("a claim of GMP, GLP or regulated-laboratory experience, which the profile does not make");
  if (new RegExp(R.aiWorkWords, "i").test(both) && !new RegExp(R.aiPosting, "i").test(posting)) bad.push("work training or evaluating AI models named in the headline or summary of a resume for a job that is not about AI models");
  for (const p of publicationsOf(profile)) {
    if (p.position === "first") continue;
    const j = p.journal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`${j}[^.]{0,60}first[- ]author|first[- ]author[^.]{0,60}${j}`, "i").test(both)) bad.push(`the ${p.journal} paper described as first author; the candidate is ${p.position || "not first"} author`);
  }
  const claims = unsupportedClaims({ headline: head.headline, summary: head.summary, skills: [], experience: [], projects: [], keywordsCovered: [], keywordsMissing: [] }, profile, posting);
  bad.push(...claims.map((c) => `"${c}" is not in the candidate's facts`));
  return bad;
}

export type WriteFn = (prompt: string, system: string) => Promise<string>;

/** The writer's headline and summary, checked; null when it fails the checks twice or cannot be reached. */
export async function writeHead(profile: Profile, entry: QueueEntry, pool: Pool, posting: string, write: WriteFn): Promise<{ head: Head | null; problems: string[] }> {
  const system = `${HEAD_SYSTEM}\n\nThe candidate:\n${JSON.stringify(candidateContext(profile), null, 1)}`;
  const shown = {
    emphasis: pool.emphasis,
    experience: pool.main.map((r) => ({ title: r.title, employer: r.org, when: r.when, bullets: r.bullets.slice(0, 3).map((b) => b.text) })),
    projects: pool.projects.slice(0, 2).map((p) => ({ name: p.title, bullets: p.bullets.slice(0, 2).map((b) => b.text) })),
    skills: pool.groups.map((g) => ({ group: g.label, items: g.items.slice(0, 8).map((i) => i.text) })),
    education: pool.education.map((e) => `${e.degree}, ${e.field}, ${e.school}, ${e.when}`),
    publications: pool.publications.map((p) => p.text),
    posting_asks_for_and_the_profile_does_not_hold: pool.missing,
  };
  let problems: string[] = [];
  let previous: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = JSON.stringify({ job: jobContext(entry), resume_content: shown, ...(attempt ? { fix_these: problems, previous_answer: previous } : {}) }, null, 1);
    try {
      const reply = HeadReply.parse(jsonIn(await write(prompt, system)));
      previous = reply;
      const head = { headline: reply.headline.trim(), summary: reply.summary.trim().replace(/\s+/g, " ") };
      problems = headProblems(head, profile, posting);
      if (!problems.length) return { head: { ...head, source: "writer", covered: reply.keywordsCovered, missing: reply.keywordsMissing }, problems: [] };
    } catch (e) {
      problems = [`the reply was not the JSON asked for: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`];
    }
  }
  return { head: null, problems };
}

// ------------------------------------------------------------------ the truth gate

/** The resume as the tool's common shape, for the truth gate and for tailored.json. Jobs without bullets are left out of the saved shape, kept in the check. */
export function asTailored(c: Content, head: Head, forSaving = false): Tailored {
  const jobs = [...c.main, ...c.additional].map((e) => ({ company: e.role.org, title: e.role.title, bullets: e.bullets }));
  return {
    headline: head.headline,
    summary: head.summary,
    skills: c.skills.flatMap((g) => g.items),
    experience: forSaving ? jobs.filter((j) => j.bullets.length) : jobs,
    projects: c.projects.map((p) => ({ name: p.role.title, bullets: p.bullets })),
    keywordsCovered: head.covered,
    keywordsMissing: head.missing,
  };
}

/** Every claim the printed page makes that the profile does not hold, and every rule it breaks. Empty when it may print. */
export function recruiterClaims(profile: Profile, c: Content, head: Head, posting: string): string[] {
  const bad = new Set<string>(unsupportedClaims(asTailored(c, head), profile, posting));
  const lines = [...c.publications.map((p) => p.text), ...Object.values(c.extras).flat(), ...c.education.flatMap((e) => e.details)];
  if (lines.length) for (const x of unsupportedClaims({ headline: "", summary: lines.join("\n"), skills: [], experience: [], projects: [], keywordsCovered: [], keywordsMissing: [] }, profile, "")) bad.add(x);
  for (const p of headProblems(head, profile, posting, head.source === "writer")) bad.add(p);
  const printed = [...c.main, ...c.additional, ...c.projects].flatMap((e) => e.bullets).concat(lines).join("\n");
  if (new RegExp(R.forbiddenClaims, "i").test(printed)) bad.add("a line that names GMP, GLP or a regulated laboratory");
  return [...bad];
}

/** Skill items made of words the profile does not hold are dropped before anything is printed, so a group label never claims more than the profile says. */
export function keepHeldSkills(pool: Pool, profile: Profile): Pool {
  const ok = (s: string) => !unsupportedClaims({ headline: "", summary: "", skills: [s], experience: [], projects: [], keywordsCovered: [], keywordsMissing: [] }, profile, "").length;
  return { ...pool, groups: pool.groups.map((g) => ({ ...g, items: g.items.filter((i) => ok(i.text)) })).filter((g) => g.items.length) };
}

// ------------------------------------------------------------------ measuring and building

/** Prints the page and measures it: its pages, and how full each one is. */
export async function measurePrint(html: string, marginIn: number, file: string): Promise<Measure> {
  // The fitter prints many times; a Chrome that has not yet let go of the print profile is waited out, not fatal.
  let pages = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      pages = await printPdf(html, file);
      break;
    } catch (err) {
      if (attempt >= R.printRetries) throw err;
      await new Promise((r) => setTimeout(r, R.printRetryMs));
    }
  }
  const layout = pdfLayout(readFileSync(file));
  const fill = pageFill(layout, marginIn * 72);
  // Where the sections fall is known only from a measuring print, whose headings carry marker colours.
  const marked = layout.some((p) => p.marks.length);
  return { pages: layout.length || pages, fill, ...(marked ? sectionBreaks(layout) : {}) };
}

export type HtmlMeasurer = (html: string, marginIn: number) => Promise<Measure>;

export type RecruiterOptions = {
  pages: Pages;
  outPdf: string;
  /** Ask the writer for the headline and summary. Off: they are built from the profile. */
  writer?: boolean;
  write?: WriteFn;
  /** Stands in for printing, in tests. With it, no PDF is written. */
  measure?: HtmlMeasurer;
  /** A file that keeps the writer's headline and summary for this job, so the one-page and two-page prints say the same. */
  headCache?: string;
};

export type RecruiterResult = {
  pdf: string | null;
  emphasis: Emphasis;
  requested: 1 | 2;
  pages: number;
  fill: number[];
  /** From the measuring print: whether a section ran across pages, and how many sections page one holds. */
  split: boolean | null;
  page1Sections: number | null;
  /** The air spread over page one, when the fit added any. */
  stretch: Stretch | null;
  exact: boolean;
  note: string;
  renders: number;
  level: number;
  levels: number;
  density: number;
  fontPt: number;
  head: Head;
  headProblems: string[];
  content: Content;
  tailored: Tailored;
  covered: string[];
  missing: string[];
};

const HeadCache = z.object({ key: z.string(), headline: z.string(), summary: z.string(), covered: z.array(z.string()), missing: z.array(z.string()) });

export async function buildRecruiterResume(profile: Profile, entry: QueueEntry, opts: RecruiterOptions): Promise<RecruiterResult> {
  const emphasis = emphasisFor(entry);
  const pool = keepHeldSkills(buildPool(profile, entry, emphasis), profile);
  const steps = stepsOf(pool);
  const posting = `${entry.job.company} ${entry.job.title} ${entry.job.description ?? ""}`;
  const target = pagesFor(opts.pages, emphasis);
  const fallback = profileHead(profile, pool, postingOf(entry));

  // The headline and summary: the writer's when asked and they pass, the profile's otherwise.
  let head: Head = fallback;
  let problems: string[] = [];
  if (opts.writer) {
    const key = hashOf({ profile: contextFingerprint(profile), job: entry.job.id, posting, emphasis, system: HEAD_SYSTEM, writer: writerLabel() });
    let cached: Head | null = null;
    if (opts.headCache && existsSync(opts.headCache)) {
      try {
        const c = HeadCache.parse(JSON.parse(readFileSync(opts.headCache, "utf8")));
        if (c.key === key && !headProblems(c, profile, posting).length) cached = { headline: c.headline, summary: c.summary, source: "writer", covered: c.covered, missing: c.missing };
      } catch {
        cached = null;
      }
    }
    if (cached) head = cached;
    else {
      const write = opts.write ?? ((p: string, s: string) => runWriter(p, s, { purpose: "tailor", jobId: entry.job.id }));
      const got = await writeHead(profile, entry, pool, posting, write).catch((e: unknown) => ({ head: null, problems: [`the writer could not be reached: ${e instanceof Error ? e.message : String(e)}`] }));
      problems = got.problems;
      if (got.head) {
        head = got.head;
        if (opts.headCache) {
          mkdirSync(path.dirname(opts.headCache), { recursive: true });
          writeFileSync(opts.headCache, JSON.stringify({ key, headline: head.headline, summary: head.summary, covered: head.covered, missing: head.missing }, null, 2));
        }
      }
    }
  }
  head = { ...head, covered: [...new Set([...pool.covered, ...head.covered])], missing: [...new Set([...pool.missing, ...head.missing])] };

  // The truth gate, on everything the fullest page could print: every smaller page prints a part of it.
  const fullest = contentAt(pool, steps, steps.length);
  let claims = recruiterClaims(profile, fullest, head, posting);
  if (claims.length && head.source === "writer") {
    problems = [...problems, ...claims];
    head = { ...fallback, covered: head.covered, missing: head.missing };
    claims = recruiterClaims(profile, fullest, head, posting);
  }
  if (claims.length) throw new Error(`the recruiter resume would claim what the profile does not say: ${claims.slice(0, 8).join(", ")}`);

  const template = readFileSync(recruiterTemplate(), "utf8");
  const densities = R.densities;
  // Measuring prints mark each section heading, so the fit can keep sections whole.
  const htmlAt = (level: number, d: number, stretch?: Stretch) => recruiterHtml(profile, contentAt(pool, steps, level), head, densities[d] as Density, template, { marks: true, stretch: stretch ?? null });
  const scratch = path.join(path.dirname(opts.outPdf), `.fit-${path.basename(opts.outPdf, ".pdf")}`);
  const measureHtml: HtmlMeasurer =
    opts.measure ??
    (async (html, marginIn) => {
      mkdirSync(scratch, { recursive: true });
      return measurePrint(html, marginIn, path.join(scratch, "trial.pdf"));
    });
  let fit: FitResult;
  try {
    // What the content at a level is worth: the steps' own worths, so a minor line costs little to drop.
    const worth = steps.reduce<number[]>((acc, st) => [...acc, (acc[acc.length - 1] ?? 0) + st.worth], [0]);
    fit = await fitPages(target, steps.length, densities.length, (level, d, stretch) => measureHtml(htmlAt(level, d, stretch), (densities[d] as Density).marginIn), R.fit, (level) => worth[level] ?? 0);
  } finally {
    if (!opts.measure) rmSync(scratch, { recursive: true, force: true });
  }

  const content = contentAt(pool, steps, fit.level);
  const density = densities[fit.density] as Density;
  let measure = fit.measure;
  let pdf: string | null = null;
  if (!opts.measure) {
    mkdirSync(path.dirname(opts.outPdf), { recursive: true });
    // The real print: the fitted content, spacing and any added air, with the headings in their own colour.
    const printed = await measurePrint(recruiterHtml(profile, content, head, density, template, { stretch: fit.stretch }), density.marginIn, opts.outPdf);
    measure = { ...printed, ...(fit.measure.split !== undefined ? { split: fit.measure.split } : {}), ...(fit.measure.page1Sections !== undefined ? { page1Sections: fit.measure.page1Sections } : {}) };
    pdf = opts.outPdf;
  }
  return {
    pdf,
    emphasis,
    requested: target,
    pages: measure.pages,
    fill: measure.fill,
    split: fit.measure.split ?? null,
    page1Sections: fit.measure.page1Sections ?? null,
    stretch: fit.stretch,
    exact: fit.exact && measure.pages === fit.measure.pages,
    note: fit.note,
    renders: fit.renders + (opts.measure ? 0 : 1),
    level: fit.level,
    levels: steps.length,
    density: fit.density,
    fontPt: Math.max(R.minFontPt, density.fontPt),
    head,
    headProblems: problems,
    content,
    tailored: asTailored(content, head, true),
    covered: head.covered,
    missing: head.missing,
  };
}

/** The recruiter resume as Markdown, next to the PDF, for reading and for pasting into a plain-text box. */
export function recruiterMarkdown(profile: Profile, c: Content, head: Head): string {
  const H = R.headings;
  const out: string[] = [`# ${displayName(profile)}`, head.headline, "", contactItems(profile).join(" | ")];
  const entries = (list: Content["main"]) => list.flatMap((e) => [``, `**${e.role.title}**, ${e.role.org}${e.role.location ? `, ${e.role.location}` : ""} (${e.role.when})`, ...e.bullets.map((b) => `- ${b}`)]);
  const parts: Record<SectionId, () => string[]> = {
    summary: () => (head.summary ? [`## ${H.summary}`, "", head.summary] : []),
    skills: () => (c.skills.length ? [`## ${H.skills}`, "", ...c.skills.map((g) => `- **${g.label}:** ${g.items.join(", ")}`)] : []),
    experience: () => (c.main.length ? [`## ${H.experience}`, ...entries(c.main)] : []),
    additional: () => (c.additional.length ? [`## ${H.additional}`, ...entries(c.additional)] : []),
    projects: () => (c.projects.length ? [`## ${H.projects}`, ...entries(c.projects)] : []),
    education: () => (c.education.length ? [`## ${H.education}`, "", ...c.education.flatMap((e) => [`- **${e.degree}, ${e.field}**${e.minor ? `, minor in ${e.minor}` : ""}, ${e.school}, ${e.when}`, ...e.details.map((d) => `  ${d}`)])] : []),
    publications: () => (c.publications.length ? [`## ${H.publications}`, "", ...c.publications.map((p) => `- ${p.lead}${p.me ? `**${p.me}**` : ""}${p.tail}`)] : []),
    honors: () => (c.extras.honors.length ? [`## ${H.honors}`, "", ...c.extras.honors.map((p) => `- ${p}`)] : []),
    presentations: () => (c.extras.presentations.length ? [`## ${H.presentations}`, "", ...c.extras.presentations.map((p) => `- ${p}`)] : []),
    training: () => (c.extras.training.length ? [`## ${H.training}`, "", ...c.extras.training.map((p) => `- ${p}`)] : []),
    service: () => (c.extras.service.length ? [`## ${H.service}`, "", ...c.extras.service.map((p) => `- ${p}`)] : []),
  };
  for (const id of R.sectionOrder[c.emphasis] as readonly SectionId[]) {
    const lines = parts[id]();
    if (lines.length) out.push("", ...lines);
  }
  return out.join("\n") + "\n";
}
