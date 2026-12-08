/**
 * A resume and a cover letter written for one job, from the profile and the posting, by the
 * writer. Every line of them is checked against the profile before it is kept: a number the
 * profile does not hold, or a name of a tool or a place the profile never mentions, is a claim
 * the candidate did not make, and the document is refused. The method follows the drafter and
 * verifier workflow of MadsLorentzen/ai-job-search (MIT), redone here in code against the profile.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { InvalidArgumentError } from "commander";
import { z } from "zod";
import { DOCUMENTS, PATHS } from "../config.js";
import { buildRecruiterResume, recruiterMarkdown, type Pages, type RecruiterResult } from "./recruiter.js";
import { candidateContext, contextFingerprint, runWriter, writerLabel } from "../answers/resolve.js";
import { jobContext } from "../answers/context.js";
import type { QueueEntry } from "../jobs/queue.js";
import type { Profile } from "../profile/schema.js";
import { hashOf } from "../util/cache.js";
import { coverHtml, coverLetterText, prettyMonth, printPdf, resumeHtml } from "./render.js";
import { yearsOfExperience } from "../profile/fieldKeys.js";
import { buildOps, canDriveWord, checkEdits, fixYears, jsonIn, parseStructure, resumeKindFor, verifyBuild, wordBuild, wordDump, type ResumeEdits } from "./resumeLibrary.js";

export const Tailored = z.object({
  /** One line under the name: the role the candidate is applying for, in the posting's words. */
  headline: z.string().min(3).max(120),
  /** Two or three sentences, written for this posting. */
  summary: z.string().min(40).max(900),
  /** The skills that matter for this posting, most relevant first, each one taken from the profile. A longer list is cut, not refused, and so is a skill too long for one line: a skill line is a name, not a sentence. */
  skills: z.array(z.string().min(1)).transform((a) => a.filter((s) => s.length <= 60)).pipe(z.array(z.string()).min(3)).transform((a) => a.slice(0, DOCUMENTS.maxSkills)),
  /** The profile's jobs, with the bullets that matter for this posting, in the profile's own words. */
  experience: z.array(z.object({ company: z.string(), title: z.string(), bullets: z.array(z.string().min(10).max(400)).min(1).transform((b) => b.slice(0, DOCUMENTS.maxBullets)) })).min(1),
  projects: z.array(z.object({ name: z.string(), bullets: z.array(z.string().min(10).max(400)).min(1).transform((b) => b.slice(0, DOCUMENTS.maxBullets)) })).default([]),
  coverLetter: z.object({ greeting: z.string().max(80), paragraphs: z.array(z.string().min(40).max(1600)).min(2).transform((p) => p.slice(0, 6)), closing: z.string().max(80) }).optional(),
  /** The posting's keywords the resume now carries, and the ones the profile cannot support. */
  keywordsCovered: z.array(z.string()).default([]),
  keywordsMissing: z.array(z.string()).default([]),
});
export type Tailored = z.infer<typeof Tailored>;

export type Documents = { dir: string; resume: string; cover: string | null; coverText: string | null; json: string };

/**
 * Which resume a job carries: "recruiter" (laid out by the tool for the job, `recruiter.ts`, on
 * `pages` pages), "library" (the candidate's own Word files, lightly tailored) or "draft" (the
 * writer's one-page draft).
 */
export type ResumeBuilder = "recruiter" | "library" | "draft";
export type ResumeMode = { builder: ResumeBuilder; pages: Pages };

/** What the recruiter resume came to, kept with the documents and printed by `tailor`. */
export type RecruiterReport = { emphasis: string; requested: 1 | 2; pages: number; firstPageFill: number; lastPageFill: number; exact: boolean; note: string; headline: "writer" | "profile"; fontPt: number; renders: number };

/** The mode for one command: what the command asked for, else the profile's standing choice, else the library when there is one, else the draft. `--pages` alone means the recruiter resume. */
export function resumeModeFor(profile: Pick<Profile, "resumeBuilder" | "resumeLibrary">, asked: { builder?: ResumeBuilder | undefined; pages?: Pages | undefined } = {}): ResumeMode {
  const standing = profile.resumeBuilder;
  if (asked.builder) return { builder: asked.builder, pages: asked.pages ?? standing?.pages ?? "auto" };
  if (asked.pages !== undefined) return { builder: "recruiter", pages: asked.pages };
  if (standing) return { builder: standing.use, pages: standing.pages };
  return { builder: profile.resumeLibrary?.length ? "library" : "draft", pages: "auto" };
}

export const modeKey = (m: ResumeMode) => (m.builder === "recruiter" ? `recruiter:${m.pages}` : m.builder);

/** `--pages`: 1, 2 or auto, and nothing else. The error is commander's, so the command line names the option. */
export function parsePages(value: string): Pages {
  const v = value.trim().toLowerCase();
  if (v === "1") return 1;
  if (v === "2") return 2;
  if (v === "auto") return "auto";
  throw new InvalidArgumentError(`--pages takes 1, 2 or auto, not "${value}"`);
}

/** `--builder`: recruiter, library or draft. */
export function parseBuilder(value: string): ResumeBuilder {
  const v = value.trim().toLowerCase();
  if (v === "recruiter" || v === "library" || v === "draft") return v;
  throw new InvalidArgumentError(`--builder takes recruiter, library or draft, not "${value}"`);
}

const reportOf = (r: RecruiterResult): RecruiterReport => ({
  emphasis: r.emphasis,
  requested: r.requested,
  pages: r.pages,
  firstPageFill: Math.round((r.fill[0] ?? 0) * 1000) / 1000,
  lastPageFill: Math.round((r.fill[r.fill.length - 1] ?? 0) * 1000) / 1000,
  exact: r.exact,
  note: r.note,
  headline: r.head.source,
  fontPt: r.fontPt,
  renders: r.renders,
});

/**
 * What this run wants: a resume written per job, and a cover letter wherever a form has a box for one. With
 * `besideResume`, a form with no such box gets the cover letter in its resume box, where that box takes several files.
 * Off unless asked.
 */
let policy = { resume: false, cover: false, besideResume: false };
export const documentPolicy = () => policy;
export const setDocumentPolicy = (p: { resume: boolean; cover: boolean; besideResume?: boolean }) => {
  policy = { ...p, besideResume: p.cover && !!p.besideResume };
};

const SYSTEM = [
  "You write a one-page resume and, when asked, a one-page cover letter for one candidate and one job posting. You are given the candidate's facts, experience, projects and skills, the voice rules, and the posting.",
  "Reply with one JSON object and nothing else: {\"headline\": string, \"summary\": string, \"skills\": [string], \"experience\": [{\"company\": string, \"title\": string, \"bullets\": [string]}], \"projects\": [{\"name\": string, \"bullets\": [string]}], \"coverLetter\": {\"greeting\": string, \"paragraphs\": [string], \"closing\": string} | omitted, \"keywordsCovered\": [string], \"keywordsMissing\": [string]}.",
  "",
  "Truth comes first.",
  "- Every company, title, project, date, number, tool, language, place and credential comes from the candidate's facts. Never add one. A keyword the posting wants and the candidate's facts do not support goes in keywordsMissing, never in the resume.",
  "- Bullets are the candidate's own bullets, kept whole or shortened. You may reorder them and pick the ones that matter for this posting. You may not add a number, a tool or an outcome that the bullet did not have.",
  "- Work authorization, citizenship, education and dates are exactly as given and are not mentioned unless the posting asks.",
  "- Publications: use each author position exactly as the facts give it, and never write a count of first-author papers the facts do not state.",
  "- Travel: a resume or cover letter does not mention willingness to travel unless the posting makes travel a clear, central part of the job (field roles, regular site visits, a stated travel share). Form questions about travel are answered from the standing answers, not here.",
  "- A summary or headline describes the candidate in general (credential, expertise, techniques, kinds of work); one project, result or incident is told only in a bullet or a cover letter paragraph, in the facts' own scope and nothing wider.",
  "",
  "What makes it tailored.",
  "- The headline names the role in the posting's words. The summary says in two or three sentences what the candidate has built and why it fits this posting.",
  "- Skills: only skills the facts hold, ordered by what the posting asks for first. Use the posting's spelling when the facts have the same thing.",
  "- Experience: every job from the facts, most recent first, with the bullets that speak to this posting. Projects: the ones that speak to it, with their bullets.",
  "- The cover letter must read as the candidate wrote it himself: plain, specific, in the register of the voice rules and the candidate's own letter structure described in them. Concrete things done, with the real names of techniques, instruments and compound classes. No stock phrases, no dashes as punctuation, no semicolons, no exclamation marks, no lists of three adjectives, no \"not only X but Y\". Long sentences are fine when each carries one idea.",
  "- Cover letter, when asked: the greeting \"Dear Hiring Manager,\" unless the posting names a person, then five or six paragraphs, 320 to 450 words, then a closing. The closing is the sign-off words only (\"Sincerely,\"); the name is printed under it by the page. Paragraph one names the position (and the requisition number if the posting gives one) and says in two sentences how the candidate's background fits the areas the role calls for. Each middle paragraph takes one thing the posting asks for and answers it with specific facts: what was designed, made, measured or decided, with the numbers from the facts. One paragraph covers collaboration, mentoring or communication when the posting asks for it. When the posting asks for something the facts do not hold (GMP, a technique, an industry setting), one short paragraph says so plainly and says what carries over, as the candidate's own letters do. The last paragraph says why this role or company, and that the candidate would welcome a conversation. It never claims to have done something the facts do not say. The company's own name and the posting's words are fine; nothing else that is not in the facts.",
  "- Plain words. No hype, no em dashes, no exclamation marks, no first-person in the resume bullets.",
].join("\n");

/** What the second pass is told to do with the first draft. It returns the same JSON shape, revised. */
const REVIEW_RULES = [
  "You are now the reviewer. Read the draft as the hiring manager for this posting would, then return the revised document in the same JSON shape.",
  "Cut every sentence that says nothing specific. Each bullet starts with a verb and carries one fact. No bullet repeats another.",
  "The summary leads with the one thing from the facts that best answers what this posting asks for, in plain words.",
  "Skills: the posting's words first, then the rest; nothing the facts do not hold.",
  "Cover letter: five or six paragraphs, 320 to 450 words. The first paragraph names the position and ties the candidate's background to the areas the role calls for. Each middle paragraph answers one thing the posting asks for with specific facts, names and numbers. Include the paragraph on what the candidate would be learning when the posting asks for something the facts do not hold. The last paragraph says why this role and invites a conversation. Cut any sentence that says nothing specific. Keep it as thorough as the candidate's own letters.",
  "Read the letter as the candidate would write it himself. Any sentence he would not say is rewritten in plain words or cut. No stock phrases, no dashes as punctuation, no semicolons, no exclamation marks.",
  "Keep every number and name exactly as in the facts. Add nothing. Remove any claim the facts do not support.",
];

/**
 * What in a cover letter reads as machine-written: a stock phrase, a dash used as punctuation, an
 * exclamation mark, a sentence that runs on, a letter that runs long. Empty when it reads as typed.
 */
export function machineTells(t: Tailored): string[] {
  const letter = t.coverLetter;
  if (!letter) return [];
  const text = [letter.greeting, ...letter.paragraphs, letter.closing].join("\n");
  const lower = text.toLowerCase();
  const tells: string[] = DOCUMENTS.machinePhrases.filter((p) => lower.includes(p)).map((p) => `the phrase "${p}"`);
  if (/[\u2014\u2013]|\s-\s/.test(text)) tells.push("a dash used as punctuation");
  if (text.includes("!")) tells.push("an exclamation mark");
  if (/[;]/.test(text)) tells.push("a semicolon");
  const sentences = letter.paragraphs.join(" ").split(/(?<=[.?])\s+/).filter(Boolean);
  const long = sentences.filter((s) => s.split(/\s+/).length > DOCUMENTS.maxSentenceWords);
  if (long.length) tells.push(`${long.length} sentence(s) over ${DOCUMENTS.maxSentenceWords} words`);
  const words = letter.paragraphs.join(" ").split(/\s+/).length;
  if (words > DOCUMENTS.maxLetterWords) tells.push(`${words} words, over ${DOCUMENTS.maxLetterWords}`);
  if (words < DOCUMENTS.minLetterWords) tells.push(`${words} words, under ${DOCUMENTS.minLetterWords}: say more, with specific facts`);
  const starts = letter.paragraphs.filter((p) => /^I\b/.test(p.trim())).length;
  if (letter.paragraphs.length >= 3 && starts === letter.paragraphs.length) tells.push("every paragraph starts with I");
  return tells;
}

/** The claims a draft makes that the profile does not hold: numbers, and capitalized names of tools, places and companies. */
export function unsupportedClaims(t: Tailored, profile: Profile, posting: string): string[] {
  const raw = JSON.stringify({ e: profile.experience, p: profile.projects, s: profile.skills, f: profile.facts, su: profile.summary, ed: profile.education, n: profile.name, l: profile.links, a: profile.address, b: profile.answers, pu: profile.publications ?? [] }).toLowerCase();
  // "18,000+" in the draft and "18,000" in the profile are the same number; "REST APIs" and "REST API" the same thing.
  const corpus = `${raw} ${raw.replace(/(\d),(?=\d{3})/g, "$1")}`;
  const postingCorpus = posting.toLowerCase();
  const plain = new Set<string>(DOCUMENTS.plainWords.map((w) => w.toLowerCase()));
  const known = (word: string, allowPosting: boolean) => {
    const forms = [word, word.replace(/s$/, ""), word.replace(/es$/, ""), `${word}s`];
    return forms.some((f) => f.length >= 2 && (corpus.includes(f) || (allowPosting && postingCorpus.includes(f))));
  };
  const bad = new Set<string>();
  const check = (text: string, allowPosting: boolean) => {
    for (const n of text.match(/\d[\d,.]*\s*(?:%|k\b|\+)?/g) ?? []) {
      const digits = n.replace(/[^\d]/g, "");
      if (digits.length >= 2 && !corpus.includes(digits) && !(allowPosting && postingCorpus.includes(digits))) bad.add(n.trim());
    }
    const sentences = text.split(/(?<=[.!?:;])\s+|\n+/);
    for (const s of sentences) {
      const words = s.split(/\s+/);
      words.forEach((raw, i) => {
        const w = raw.replace(/^[("'\[]+|[)"',.:;!?\]]+$/g, "");
        if (!/^[A-Z][A-Za-z0-9+#.-]{1,}$/.test(w) || i === 0 || plain.has(w.toLowerCase())) return;
        if (known(w.toLowerCase(), allowPosting)) return;
        bad.add(w);
      });
    }
  };
  check(t.headline, true);
  check(t.summary, true);
  // A skill is a phrase; it is the profile's when every word of it that carries meaning is.
  for (const s of t.skills) {
    const words = s.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 3 && !plain.has(w));
    if (!corpus.includes(s.toLowerCase()) && !(words.length && words.every((w) => known(w, false)))) bad.add(s);
  }
  for (const e of t.experience) {
    if (!profile.experience.some((x) => x.company.toLowerCase().includes(e.company.toLowerCase()) || e.company.toLowerCase().includes(x.company.toLowerCase()))) bad.add(`job at ${e.company}`);
    for (const b of e.bullets) check(b, false);
  }
  for (const p of t.projects) {
    if (!profile.projects.some((x) => x.name.toLowerCase().includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(x.name.toLowerCase()))) bad.add(`project ${p.name}`);
    for (const b of p.bullets) check(b, false);
  }
  if (t.coverLetter) for (const p of t.coverLetter.paragraphs) check(p, true);
  // A count of first-author papers is a claim a name check cannot see. The profile holds one such paper, and says so.
  const written = [t.summary, ...(t.coverLetter?.paragraphs ?? [])].join(" ");
  if (/\b(?:two|three|four|2|3|4|several|multiple|both|most|all)\s+(?:of them\s+|of which\s+)?as first[- ]author|\b(?:two|three|four|several|multiple)\s+first[- ]author/i.test(written)) bad.add("more than one first-author paper");
  return [...bad];
}

/** A folder name a person can read: Company_Role_id, with anything that is not a letter or a digit folded to one underscore. */
const slug = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
export const documentsDir = (entry: Pick<QueueEntry, "job">) => path.join(PATHS.documents, `${slug(entry.job.company)}_${slug(entry.job.title)}_${entry.job.id}`);

/** The folder of a job's tailored documents, found by the job id at the end of its name. */
const findDir = (jobId: string): string | null => {
  if (!existsSync(PATHS.documents)) return null;
  const name = readdirSync(PATHS.documents).find((n) => n.endsWith(`_${jobId}`) || n === jobId);
  return name ? path.join(PATHS.documents, name) : null;
};

/**
 * The file a form is given: a copy of the written document named after the candidate
 * ("Ada_Lovelace_Resume.pdf"), so the board and the recruiter who downloads it see whose it is,
 * and not "resume.pdf". The copy sits beside the original and is made again when the original is newer.
 */
export function namedCopy(file: string, profile: Pick<Profile, "name">, kind: "Resume" | "Cover_Letter"): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[^\w-]+/g, "").trim();
  const base = [clean(profile.name.first), clean(profile.name.last), kind].filter(Boolean).join("_");
  const out = path.join(path.dirname(file), `${base}${path.extname(file)}`);
  try {
    if (!existsSync(out) || statSync(out).mtimeMs < statSync(file).mtimeMs) copyFileSync(file, out);
    return out;
  } catch {
    return file;
  }
}

/** The tailored documents on disk for a job, when they were written for the current profile, or null. */
export function documentsFor(jobId: string, profile?: Profile): Documents | null {
  const dir = findDir(jobId);
  if (!dir) return null;
  const json = path.join(dir, "tailored.json");
  if (!existsSync(json)) return null;
  try {
    const saved = z.object({ fingerprint: z.string(), tailored: Tailored }).parse(JSON.parse(readFileSync(json, "utf8")));
    if (profile && saved.fingerprint !== tailorFingerprint(profile)) return null;
    const resume = path.join(dir, "resume.pdf");
    const cover = path.join(dir, "cover.pdf");
    if (!existsSync(resume)) return null;
    const letter = saved.tailored.coverLetter;
    return { dir, resume, cover: existsSync(cover) ? cover : null, coverText: letter ? coverLetterText(letter, profile) : null, json };
  } catch {
    return null;
  }
}

const tailorFingerprint = (profile: Profile) => hashOf(`${contextFingerprint(profile)}|${SYSTEM}|${writerLabel()}`);

const parse = (text: string): Tailored => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("the writer did not return JSON");
  const r = Tailored.safeParse(JSON.parse(text.slice(start, end + 1)));
  if (!r.success) throw new Error(`the draft is not in the expected shape: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 4).join("; ")}`);
  return r.data;
};

/**
 * Writes the documents for one job: asks the writer, checks every claim against the profile (once
 * more with the unsupported ones named, if the first draft had any), renders the PDFs, and keeps
 * them under documents/tailored/<Company>_<Role>_<job id>/. Existing documents for the same profile are reused unless fresh.
 */
export type TailorOptions = {
  cover: boolean;
  fresh?: boolean;
  /** Which resume, and on how many pages. Left out: the profile's standing choice (`resumeModeFor`). */
  mode?: ResumeMode;
  /** The recruiter resume asks the writer for its headline and summary unless this is false. */
  writer?: boolean;
};
export type Tailoring = Documents & { tailored: Tailored; reused: boolean; recruiter?: RecruiterReport };

const inflight = new Map<string, Promise<Tailoring>>();

/** One job's documents are written once at a time: a second call while the first is running joins it. */
export function tailorJob(profile: Profile, entry: QueueEntry, opts: TailorOptions): Promise<Tailoring> {
  const running = inflight.get(entry.job.id);
  if (running && !opts.fresh) return running;
  const p = tailorJobNow(profile, entry, opts).finally(() => inflight.delete(entry.job.id));
  inflight.set(entry.job.id, p);
  return p;
}

const Saved = z.object({ tailored: Tailored, mode: z.string().optional(), recruiter: z.custom<RecruiterReport>((v) => typeof v === "object" && v !== null).optional() });

async function tailorJobNow(profile: Profile, entry: QueueEntry, opts: TailorOptions): Promise<Tailoring> {
  const mode = opts.mode ?? resumeModeFor(profile);
  if (mode.builder === "library" && !profile.resumeLibrary?.length) throw new Error("the profile has no resumeLibrary of Word resumes to use; choose --builder recruiter or draft");
  const have = opts.fresh ? null : documentsFor(entry.job.id, profile);
  if (have && (!opts.cover || have.cover)) {
    const saved = Saved.parse(JSON.parse(readFileSync(have.json, "utf8")));
    // Documents written before modes were kept are the library's or the draft's, as the profile had it.
    const was = saved.mode ?? (profile.resumeLibrary?.length ? "library" : "draft");
    if (was === modeKey(mode)) return { ...have, tailored: saved.tailored, reused: true, ...(saved.recruiter ? { recruiter: saved.recruiter } : {}) };
  }
  const recruiter = mode.builder === "recruiter";
  // The writer's full draft is needed for the draft resume, and for a cover letter whatever the resume.
  const drafted = !recruiter || opts.cover ? await draftDocuments(profile, entry, opts.cover, mode.builder === "draft") : null;
  const dir = documentsDir(entry);
  mkdirSync(dir, { recursive: true });
  const resume = path.join(dir, "resume.pdf");
  let fitted: Tailored;
  let report: RecruiterReport | undefined;
  if (recruiter) {
    const built = await buildRecruiterResume(profile, entry, { pages: mode.pages, outPdf: resume, writer: opts.writer !== false, headCache: path.join(dir, "headline.json") });
    report = reportOf(built);
    fitted = {
      ...built.tailored,
      ...(drafted?.coverLetter ? { coverLetter: drafted.coverLetter } : {}),
      keywordsCovered: [...new Set([...built.covered, ...(drafted?.keywordsCovered ?? [])])],
      keywordsMissing: [...new Set([...built.missing, ...(drafted?.keywordsMissing ?? [])])],
    };
    writeFileSync(path.join(dir, "resume.md"), recruiterMarkdown(profile, built.content, built.head));
  } else {
    fitted = drafted as Tailored;
    if (mode.builder === "library") {
      // The candidate's own resume files, tailored lightly. Never the tool's own layout: if Word cannot make it, the profile's resume goes as it is.
      const made = await tailorLibraryResume(profile, entry, resume).catch(() => null);
      if (!made) copyFileSync(profile.resume.path, resume);
    } else {
      // A resume over the page limit loses its last project bullets, then its last experience bullets, until it fits.
      for (let round = 0; round < 8; round++) {
        const pages = await printPdf(resumeHtml(profile, fitted), resume);
        if (pages <= DOCUMENTS.resumePages) break;
        const trimmed = trimOnce(fitted);
        if (!trimmed) break;
        fitted = trimmed;
      }
      writeFileSync(path.join(dir, "resume.md"), resumeMarkdown(profile, fitted));
    }
  }
  let cover: string | null = null;
  if (opts.cover && fitted.coverLetter) {
    cover = path.join(dir, "cover.pdf");
    await printCoverPdf(profile, entry, fitted, cover);
  }
  writeFileSync(path.join(dir, "tailored.json"), JSON.stringify({ fingerprint: tailorFingerprint(profile), job: { id: entry.job.id, company: entry.job.company, title: entry.job.title, url: entry.job.url }, at: new Date().toISOString(), mode: modeKey(mode), ...(report ? { recruiter: report } : {}), tailored: fitted }, null, 2));
  const letter = fitted.coverLetter;
  return { dir, resume, cover, coverText: letter ? coverLetterText(letter, profile) : null, json: path.join(dir, "tailored.json"), tailored: fitted, reused: false, ...(report ? { recruiter: report } : {}) };
}

/**
 * A recruiter resume printed only to be looked at: documents/tailored-preview/<Company>_<Role>_<id>/
 * resume-<n>p.pdf with its Markdown and what the fit measured. Nothing reads it back, so it is never
 * attached to an application, and the documents in documents/tailored/ are not touched.
 */
export async function previewRecruiter(profile: Profile, entry: QueueEntry, pages: Pages, opts: { writer?: boolean } = {}): Promise<{ pdf: string; report: RecruiterReport; tailored: Tailored }> {
  const dir = path.join(PATHS.tailoredPreview, path.basename(documentsDir(entry)));
  mkdirSync(dir, { recursive: true });
  const name = `resume-${pages === "auto" ? "auto" : `${pages}p`}`;
  const pdf = path.join(dir, `${name}.pdf`);
  const built = await buildRecruiterResume(profile, entry, { pages, outPdf: pdf, writer: opts.writer !== false, headCache: path.join(dir, "headline.json") });
  const report = reportOf(built);
  writeFileSync(path.join(dir, `${name}.md`), recruiterMarkdown(profile, built.content, built.head));
  writeFileSync(path.join(dir, `${name}.fit.json`), JSON.stringify({ job: { id: entry.job.id, company: entry.job.company, title: entry.job.title }, at: new Date().toISOString(), ...report, fill: built.fill, split: built.split, page1Sections: built.page1Sections, stretch: built.stretch, level: built.level, levels: built.levels, density: built.density, headProblems: built.headProblems, keywordsCovered: built.covered, keywordsMissing: built.missing }, null, 2));
  return { pdf, report, tailored: built.tailored };
}

/**
 * The writer's draft for one job: the resume parts and, when asked, the cover letter, reviewed once
 * and held to the profile. `checkResume` false holds only the cover letter to the facts, for a
 * resume that does not come from this draft (the library's, or the recruiter resume).
 */
async function draftDocuments(profile: Profile, entry: QueueEntry, coverWanted: boolean, checkResume: boolean): Promise<Tailored> {
  const opts = { cover: coverWanted };
  const system = `${SYSTEM}\n\nThe candidate:\n${JSON.stringify(candidateContext(profile), null, 1)}`;
  const job = jobContext(entry);
  const posting = `${entry.job.company} ${entry.job.title} ${entry.job.description ?? ""}`;
  // A reply in the wrong shape (a headline over its length, a missing field) is asked for once more, with what was wrong.
  const ask = async (p: string): Promise<Tailored> => {
    try {
      return parse(await runWriter(p, system, { purpose: "tailor", jobId: entry.job.id }));
    } catch (e) {
      const fix = JSON.stringify({ ...JSON.parse(p), fix_this: `Your last reply was rejected: ${e instanceof Error ? e.message : String(e)}. Reply again in the same JSON shape, within every length limit.` }, null, 1);
      return parse(await runWriter(fix, system, { purpose: "tailor", jobId: entry.job.id }));
    }
  };
  let prompt = JSON.stringify({ job, write_cover_letter: opts.cover }, null, 1);
  let tailored = await ask(prompt);
  if (DOCUMENTS.review) {
    // A second pass with fresh eyes, as a reviewer would read it: cuts filler, sharpens the opening, keeps every fact.
    const reviewed = JSON.stringify({ job, write_cover_letter: opts.cover, draft_to_review: tailored, review_rules: REVIEW_RULES }, null, 1);
    tailored = await ask(reviewed);
  }
  // When the resume comes from elsewhere (the library, the recruiter resume) the drafted one is never used, so only what is used is held to the facts.
  const used = (t: Tailored): Tailored => (checkResume ? t : { ...t, headline: "", summary: "", skills: [], experience: [], projects: [] });
  let claims = unsupportedClaims(used(tailored), profile, posting);
  let tells = machineTells(tailored);
  if (claims.length || tells.length) {
    prompt = JSON.stringify(
      {
        job,
        write_cover_letter: opts.cover,
        ...(claims.length ? { remove_these_claims_the_facts_do_not_support: claims } : {}),
        ...(tells.length ? { rewrite_the_cover_letter_without: tells, how: "Say the same things the way the candidate talks: short, plain, first person, the register of the voice rules. Do not swap one stock phrase for another." } : {}),
        previous_draft: tailored,
      },
      null,
      1,
    );
    tailored = parse(await runWriter(prompt, system, { purpose: "tailor", jobId: entry.job.id }));
    claims = unsupportedClaims(used(tailored), profile, posting);
    if (claims.length) throw new Error(`the draft still claims what the profile does not say: ${claims.slice(0, 8).join(", ")}`);
    tells = machineTells(tailored);
    if (tells.length) throw new Error(`the cover letter still reads as machine-written: ${tells.slice(0, 5).join(", ")}`);
  }
  return tailored;
}

const LIBRARY_SYSTEM = [
  "You adjust one of the candidate's own resumes for one job. The resume is already written and laid out by the candidate. You may change exactly three things and nothing else.",
  "Reply with one JSON object and nothing else: {\"summary\": string, \"subtitle\": string (only when the resume has a subtitle), \"skills\": [string], \"bullets\": {\"<job number>\": [<bullet number>, ...]}}.",
  "",
  "1. summary: rewrite the summary paragraph so it leads with what this posting asks for. Keep about the same length as the current one (it must fit the page). Plain words, first person is not used in a resume summary. Every claim, number, tool and place comes from the candidate's facts or from the current summary and bullets; never add one. Where the posting asks for something the facts do not hold (GMP, a regulated setting, a technique), say nothing about it. A resume never mentions the candidate's own use of AI tools or of Claude; that belongs on an application form, not here. Use the posting's own vocabulary only for things the facts support. When the summary gives a number of years of research experience, it is the figure the candidate's facts state. Publications: the count and the author positions only as the facts give them. No dashes as punctuation, no exclamation marks.",
  "1b. subtitle: only when the resume gives a current subtitle. It is the role line under the candidate's name, in capitals, in the form ROLE | AREA, for example LIFE SCIENCES SOLUTION CONSULTANT | SCIENTIFIC DATA & R&D. Name the role this job is, in the posting's own words, and an area the candidate's facts support. Keep about the same length. No dashes other than the bar.",
  "2. skills: the skills to show, in the order that serves this posting, most relevant first. Each is copied exactly from the current skills. Keep every one of them: the candidate set them in columns, so you only reorder them.",
  "3. bullets: for each job number, the bullet numbers to show, in order, most relevant first. Keep every job's most relevant bullets (at least one, usually two or three); drop the rest only when they do not speak to this posting. You may not reword a bullet.",
  "",
  "Truth comes first. Never state or imply GMP or regulated-laboratory experience, an author position the facts do not give, a language the facts do not list, industry employment the facts do not show, or any technique or software the facts do not hold.",
].join("\n");

const EditsReply = z.object({
  summary: z.string().optional(),
  subtitle: z.string().optional(),
  skills: z.array(z.string()).optional(),
  bullets: z.record(z.string(), z.array(z.number())).optional(),
});

/**
 * One of the candidate's own resume files, picked for the kind of job and tailored lightly (the
 * summary's words, the order of the skills, which bullets show), printed by Word. Null when Word
 * cannot be used; the caller then sends the profile's resume as it is. A change the checks refuse
 * twice is not made: the chosen resume goes as the candidate wrote it.
 */
export async function tailorLibraryResume(profile: Profile, entry: QueueEntry, outPdf: string): Promise<{ kind: string; label: string; pages: number; changed: boolean; flaws: string[]; refused: string[] } | null> {
  const library = profile.resumeLibrary ?? [];
  if (!library.length || !canDriveWord()) return null;
  const answers = (entry.fit?.answers ?? {}) as Record<string, { choice?: string } | undefined>;
  const kind = resumeKindFor(answers.resume_kind?.choice, entry.job.title, entry.job.description ?? "");
  const chosen = library.find((r) => r.kind === kind) ?? library[0];
  if (!chosen || !existsSync(chosen.docx)) return null;

  const structure = parseStructure(await wordDump(chosen.docx));
  const posting = `${entry.job.company} ${entry.job.title} ${entry.job.description ?? ""}`;
  const system = `${LIBRARY_SYSTEM}\n\nThe candidate:\n${JSON.stringify(candidateContext(profile), null, 1)}`;
  const resume = {
    summary: structure.summary?.t.trim() ?? "",
    ...(structure.subtitle ? { subtitle: structure.subtitle.t.trim() } : {}),
    skills: structure.skills.map((p) => p.t.trim()),
    jobs: structure.groups.map((g, job) => ({ job, heading: g.label, bullets: g.bullets.map((b, n) => ({ n, text: b.t.trim() })) })),
  };

  let edits: ResumeEdits = {};
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = JSON.stringify({ job: jobContext(entry), resume, ...(attempt ? { fix_these: problems, previous_answer: edits } : {}) }, null, 1);
    try {
      const reply = EditsReply.parse(jsonIn(await runWriter(prompt, system, { purpose: "tailor", jobId: entry.job.id })));
      edits = { ...(reply.summary !== undefined ? { summary: reply.summary } : {}), ...(reply.subtitle !== undefined && structure.subtitle ? { subtitle: reply.subtitle } : {}), ...(reply.skills ? { skills: reply.skills } : {}), ...(reply.bullets ? { bullets: reply.bullets } : {}) };
    } catch (e) {
      problems = [`the reply was not the JSON asked for: ${String(e).slice(0, 120)}`];
      edits = {};
      continue;
    }
    problems = checkEdits(structure, edits);
    if (edits.summary) {
      const claimed = unsupportedClaims({ headline: "", summary: edits.summary, skills: [], experience: [], projects: [], keywordsCovered: [], keywordsMissing: [] } as Tailored, profile, posting);
      problems.push(...claimed.map((c) => `the summary says "${c}", which the facts do not hold`));
    }
    if (!problems.length) break;
  }
  // What the checks refused, kept so a person can see why a resume went as it was.
  const refused = [...problems];
  if (problems.length) edits = {};
  // The years the summary states are the profile's, whether the writer rewrote the summary or left the candidate's own.
  if (structure.summary) {
    const now = edits.summary ?? structure.summary.t.trim();
    const fixed = fixYears(now, yearsOfExperience(profile));
    if (fixed !== now) edits = { ...edits, summary: fixed };
  }

  const limit = DOCUMENTS.library.pages[chosen.kind];
  let ops = buildOps(structure, edits);
  let built = await wordBuild(chosen.docx, ops, outPdf);
  let flaws = verifyBuild(built, limit);
  if (flaws.length && ops.length) {
    refused.push(...flaws);
    // A change that spoils the layout is not made: the chosen resume is printed as the candidate wrote it,
    // with only the years figure put right, which is one word and cannot move a page.
    const original = structure.summary?.t.trim() ?? "";
    const years = structure.summary ? fixYears(original, yearsOfExperience(profile)) : original;
    ops = buildOps(structure, years !== original ? { summary: years } : {});
    built = await wordBuild(chosen.docx, ops, outPdf);
    flaws = verifyBuild(built, limit);
    if (flaws.length && ops.length) {
      refused.push(...flaws);
      ops = [];
      built = await wordBuild(chosen.docx, ops, outPdf);
      flaws = verifyBuild(built, limit);
    }
  }
  return { kind: chosen.kind, label: chosen.label ?? chosen.kind, pages: built.after.pages, changed: ops.length > 0, flaws, refused };
}

/** Prints the cover letter, and again with less type and margin while it runs past its pages. The words are never cut. Returns the pages it ended on. */
export async function printCoverPdf(profile: Profile, entry: QueueEntry, t: Tailored, outFile: string): Promise<number> {
  let pages = await printPdf(coverHtml(profile, entry, t), outFile);
  for (const css of DOCUMENTS.coverCompact) {
    if (pages <= DOCUMENTS.coverPages) break;
    pages = await printPdf(coverHtml(profile, entry, t, css), outFile);
  }
  return pages;
}

/** Drops one bullet: the last of the last project with more than one, else the last of the last job with more than one. */
export function trimOnce(t: Tailored): Tailored | null {
  for (let i = t.projects.length - 1; i >= 0; i--) {
    const p = t.projects[i];
    if (p && p.bullets.length > 1) return { ...t, projects: t.projects.map((x, j) => (j === i ? { ...x, bullets: x.bullets.slice(0, -1) } : x)) };
  }
  if (t.projects.length > 1) return { ...t, projects: t.projects.slice(0, -1) };
  for (let i = t.experience.length - 1; i >= 0; i--) {
    const e = t.experience[i];
    if (e && e.bullets.length > 1) return { ...t, experience: t.experience.map((x, j) => (j === i ? { ...x, bullets: x.bullets.slice(0, -1) } : x)) };
  }
  return null;
}

/** The resume as plain Markdown, next to the PDF, for reading and for pasting. */
export function resumeMarkdown(profile: Profile, t: Tailored): string {
  const lines = [`# ${profile.name.first} ${profile.name.last}`, t.headline, "", t.summary, "", `**Skills:** ${t.skills.join(", ")}`, "", "## Experience"];
  for (const e of t.experience) {
    const src = profile.experience.find((x) => x.company.toLowerCase().includes(e.company.toLowerCase()) || e.company.toLowerCase().includes(x.company.toLowerCase()));
    lines.push("", `**${e.title}**, ${e.company}${src ? ` (${prettyMonth(src.start)} to ${src.current ? "present" : prettyMonth(src.end)})` : ""}`);
    for (const b of e.bullets) lines.push(`- ${b}`);
  }
  if (t.projects.length) {
    lines.push("", "## Projects");
    for (const p of t.projects) {
      lines.push("", `**${p.name}**`);
      for (const b of p.bullets) lines.push(`- ${b}`);
    }
  }
  lines.push("", "## Education");
  for (const e of profile.education) lines.push(`- ${e.degree}, ${e.field}${e.minor ? `, minor in ${e.minor}` : ""}, ${e.school}, ${e.startYear} to ${e.status === "in_progress" ? "expected " : ""}${e.gradYear}`);
  return lines.join("\n") + "\n";
}
