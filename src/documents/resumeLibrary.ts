/**
 * The candidate's own resumes, as Word files, tailored lightly for one job. The tool never lays a
 * resume out itself here: it picks the one of the candidate's files that fits the kind of job, and
 * changes only three things in it: the summary's words, the order of the skills, and which of each
 * job's bullets show. Every bullet and skill keeps the candidate's own wording. Word does the
 * editing and the printing (Windows), so the layout is the candidate's.
 *
 * This file is the decisions: what is in a resume, whether a proposed change is allowed, and the
 * edits it makes. It never opens Word; `wordResume.ps1` does, through `runWord` below.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childEnv, DOCUMENTS } from "../config.js";

export type ResumeKind = "analytical" | "synthetic" | "nonbench";

/** One paragraph of a Word file, numbered from 1 as Word numbers them. */
export type Para = { i: number; t: string; list: number };

export type Group = {
  /** The job's heading lines, joined: "Postdoctoral Scientist | Example Institute | Feb 2026 - Present". */
  label: string;
  bullets: Para[];
};

export type ResumeStructure = {
  summary: Para | null;
  /** The role line in capitals under the name ("LIFE SCIENCES SOLUTION CONSULTANT | SCIENTIFIC DATA & R&D"), when the resume has one. */
  subtitle: Para | null;
  groups: Group[];
  skills: Para[];
};

/** What the writer may change. A missing part is left as it is. */
export type ResumeEdits = {
  summary?: string;
  /** The role line under the name, in capitals, for a resume that has one. */
  subtitle?: string;
  /** The skills to show, in order, each exactly as the file words it. */
  skills?: string[];
  /** For a job (by its number in `groups`), the bullets to show, by their number in that job, in order. */
  bullets?: Record<string, number[]>;
};

/** One edit. `was` is the words the paragraph holds now, so a paragraph that is not the one meant is never touched. */
export type WordOp = { i: number; op: "set"; text: string; was: string } | { i: number; op: "delete"; was: string };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const SUMMARY_HEADS = new Set(["executive summary", "objective", "summary", "profile", "professional summary"]);
const EXPERIENCE_HEADS = new Set(["experience", "professional experience", "work experience", "research experience"]);
const SKILL_HEADS = new Set(["skills", "core competency", "core competencies", "technical skills", "key skills"]);
/** Headings that end whatever section came before them. */
const OTHER_HEADS = new Set([
  "education", "honors and awards", "honors & awards", "awards", "publications", "selected presentations", "presentations", "affiliations and leadership", "affiliations & leadership",
  "contact", "teaching assistantships", "references", "certifications", "projects", "leadership",
]);
const isHead = (t: string) => {
  const n = norm(t);
  return SUMMARY_HEADS.has(n) || EXPERIENCE_HEADS.has(n) || SKILL_HEADS.has(n) || OTHER_HEADS.has(n);
};

/** Reads a resume's paragraphs into the three parts that may change. Whatever it does not recognize is left out, so it is left alone. */
export function parseStructure(paras: Para[]): ResumeStructure {
  const sectionOf = (heads: Set<string>) => {
    const start = paras.findIndex((p) => heads.has(norm(p.t)));
    if (start < 0) return [] as Para[];
    const out: Para[] = [];
    for (let k = start + 1; k < paras.length; k++) {
      const p = paras[k] as Para;
      if (p.t.trim() && isHead(p.t)) break;
      out.push(p);
    }
    return out;
  };

  const summary = sectionOf(SUMMARY_HEADS).find((p) => p.t.trim() && !p.list) ?? null;
  // Before the first section heading: the name, then, on some templates, a role line in capitals with a bar in it.
  const firstHead = paras.findIndex((p) => p.t.trim() && isHead(p.t));
  const top = paras.slice(0, firstHead < 0 ? paras.length : firstHead).filter((p) => p.t.trim());
  const subtitle = top.length >= 2 && top[1] && /\|/.test(top[1].t) && top[1].t === top[1].t.toUpperCase() && !/@/.test(top[1].t) ? top[1] : null;
  const skills = sectionOf(SKILL_HEADS).filter((p) => p.t.trim());

  const groups: Group[] = [];
  let label: string[] = [];
  let open: Group | null = null;
  for (const p of sectionOf(EXPERIENCE_HEADS)) {
    const text = p.t.trim();
    if (!text) continue;
    if (p.list) {
      if (!open) {
        open = { label: label.join(" | "), bullets: [] };
        groups.push(open);
      }
      open.bullets.push(p);
    } else {
      // A heading line after bullets starts the next job.
      if (open) {
        label = [];
        open = null;
      }
      label.push(text.replace(/\s*\t+\s*/g, " | "));
    }
  }
  return { summary, subtitle, groups, skills };
}

/** What is wrong with a proposed change, in words the writer can act on. Empty when it is allowed. */
export function checkEdits(s: ResumeStructure, e: ResumeEdits, limits = DOCUMENTS.library): string[] {
  const bad: string[] = [];
  if (e.summary !== undefined) {
    if (!s.summary) bad.push("this resume has no summary paragraph to rewrite");
    else {
      const was = s.summary.t.trim().length;
      const now = e.summary.trim().length;
      if (now < Math.max(60, was * (1 - limits.summaryShrink))) bad.push(`the summary is ${now} characters; keep it near the current ${was}`);
      if (now > was * (1 + limits.summaryGrow)) bad.push(`the summary is ${now} characters and must fit the page; keep it under ${Math.floor(was * (1 + limits.summaryGrow))}`);
      if (/[–—]/.test(e.summary)) bad.push("the summary has a dash used as punctuation");
      if (e.summary.includes("!")) bad.push("the summary has an exclamation mark");
      if (/\n/.test(e.summary.trim())) bad.push("the summary must be one paragraph");
    }
  }
  if (e.subtitle !== undefined) {
    if (!s.subtitle) bad.push("this resume has no role line under the name to change");
    else {
      const t = e.subtitle.trim();
      if (t !== t.toUpperCase()) bad.push("the role line must be in capitals, like the current one");
      if (!/\|/.test(t)) bad.push('the role line keeps its form: "ROLE | AREA"');
      if (t.length < 12 || t.length > Math.max(90, s.subtitle.t.trim().length * 1.5)) bad.push(`the role line is ${t.length} characters; keep it near ${s.subtitle.t.trim().length}`);
      if (/[\u2013\u2014!]/.test(t)) bad.push("the role line has a dash used as punctuation or an exclamation mark");
    }
  }
  if (e.skills !== undefined) {
    const have = new Map(s.skills.map((p) => [norm(p.t), p.t.trim()]));
    const seen = new Set<string>();
    for (const k of e.skills) {
      const key = norm(k);
      if (!have.has(key)) bad.push(`"${k.slice(0, 40)}" is not a skill in this resume`);
      else if (seen.has(key)) bad.push(`"${k.slice(0, 40)}" is listed twice`);
      seen.add(key);
    }
    // The candidate laid the skills out in columns. Dropping one leaves a column short, so every skill stays and only the order changes.
    if (e.skills.length < s.skills.length) bad.push(`keep all ${s.skills.length} skills and change only their order`);
  }
  if (e.bullets) {
    for (const [g, keep] of Object.entries(e.bullets)) {
      const group = s.groups[Number(g)];
      if (!group) {
        bad.push(`there is no job number ${g}`);
        continue;
      }
      const ok = keep.every((k) => Number.isInteger(k) && k >= 0 && k < group.bullets.length);
      if (!ok) bad.push(`job ${g} has bullets 0 to ${group.bullets.length - 1}`);
      if (new Set(keep).size !== keep.length) bad.push(`job ${g} lists a bullet twice`);
      if (keep.length < 1) bad.push(`job ${g} needs at least one bullet`);
    }
  }
  return bad;
}

const YEAR_WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/**
 * A summary that states years of experience states the profile's figure. The candidate's own file may
 * carry an older one ("seven years"), and an application that says eight in a form and seven on the
 * resume contradicts itself. Only a figure of five to twelve years is read as the experience claim.
 */
export function fixYears(summary: string, years: number): string {
  if (!Number.isFinite(years) || years < 5 || years > 12) return summary;
  const n = Math.floor(years);
  return summary.replace(/\b(five|six|seven|eight|nine|ten|eleven|twelve|[5-9]|1[0-2])(\+?)(\s+years\b)/gi, (all, num: string, plus: string, tail: string) => {
    const was = /^\d/.test(num) ? Number(num) : YEAR_WORDS.indexOf(num.toLowerCase());
    if (was === n) return all;
    const shown = /^\d/.test(num) ? String(n) : (YEAR_WORDS[n] as string);
    return `${shown}${plus}${tail}`;
  });
}

/** The Word edits for a proposed change that `checkEdits` allowed. Only paragraphs that change are named. */
export function buildOps(s: ResumeStructure, e: ResumeEdits): WordOp[] {
  const ops: WordOp[] = [];
  if (e.summary !== undefined && s.summary && e.summary.trim() !== s.summary.t.trim()) ops.push({ i: s.summary.i, op: "set", text: e.summary.trim(), was: s.summary.t });
  if (e.subtitle !== undefined && s.subtitle && e.subtitle.trim() !== s.subtitle.t.trim()) ops.push({ i: s.subtitle.i, op: "set", text: e.subtitle.trim(), was: s.subtitle.t });
  if (e.skills !== undefined) {
    const byKey = new Map(s.skills.map((p) => [norm(p.t), p.t.trim()]));
    const order = e.skills.map((k) => byKey.get(norm(k)) as string);
    s.skills.forEach((p, k) => {
      if (k >= order.length) ops.push({ i: p.i, op: "delete", was: p.t });
      else if (order[k] !== p.t.trim()) ops.push({ i: p.i, op: "set", text: order[k] as string, was: p.t });
    });
  }
  for (const [g, keep] of Object.entries(e.bullets ?? {})) {
    const group = s.groups[Number(g)];
    if (!group) continue;
    group.bullets.forEach((p, k) => {
      if (k >= keep.length) ops.push({ i: p.i, op: "delete", was: p.t });
      else {
        const text = (group.bullets[keep[k] as number] as Para).t.trim();
        if (text !== p.t.trim()) ops.push({ i: p.i, op: "set", text, was: p.t });
      }
    });
  }
  return ops;
}

/**
 * The kind of resume a job gets, from JEV's answer about the job. A rating that predates the question
 * falls back to the title and then to the posting's own words: a title like "Automated Safety" says
 * nothing, and the description says the work is evaluating AI models.
 */
export function resumeKindFor(answer: string | undefined, title: string, description = ""): ResumeKind {
  if (answer === "analytical" || answer === "synthetic" || answer === "nonbench") return answer;
  if (/solution|consult|curat|writer|analyst|specialist|project|expert|evaluat|support|sales|product|data (scientist|science)|machine learning/i.test(title)) return "nonbench";
  if (/analytical|lc-?ms|hplc|\bqc\b|quality control|method|formulation|characteri[sz]ation/i.test(title)) return "analytical";
  const text = description.slice(0, 6000);
  const nonbench = (text.match(/\b(llms?|large language models?|benchmarks?|model evaluations?|evaluating models|ai safety|red[- ]team|machine learning|data curation|customer success|solution consult)/gi) ?? []).length;
  const bench = (text.match(/\b(synthesis|synthesi[sz]e|purification|chromatograph|reaction|medicinal chemistry|process chemistry|hplc|nmr|assay development)/gi) ?? []).length;
  if (nonbench >= 3 && nonbench > bench) return "nonbench";
  return "synthetic";
}

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "wordResume.ps1");

/** True where Word can be driven: Windows, with the helper in place. */
export const canDriveWord = () => process.platform === "win32" && existsSync(SCRIPT);

function runWord(args: string[], timeoutMs: number = DOCUMENTS.library.wordTimeoutMs): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, ...args], { env: childEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Word did not finish in time"));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.replace(/^﻿/, ""));
      else reject(new Error(`Word helper failed${err ? `: ${err.replace(/\s+/g, " ").trim().slice(0, 600)}` : ""}`));
    });
  });
}

/** Every paragraph of a Word file, read without changing it. */
export async function wordDump(docx: string): Promise<Para[]> {
  const raw = JSON.parse(await runWord(["dump", docx])) as Para | Para[];
  return Array.isArray(raw) ? raw : [raw];
}

/** What Word measured of a document: the things an edit must not change, and where each section heading sits. */
export type Measure = {
  pages: number;
  /** Drawn shapes and pictures, so a manual line or a logo that an edit would take away is noticed. */
  shapes: number;
  /** Paragraphs with a rule above or below them: the bars over section titles, and lines put in by hand. */
  borders: number;
  /** List paragraphs with nothing in them: a bullet left standing alone. */
  emptyBullets: number;
  headings: Array<{ text: string; page: number; nextPage: number }>;
};
export type Built = { before: Measure; after: Measure };

const asList = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const tidy = (m: Measure): Measure => ({ ...m, headings: asList(m.headings) });

/**
 * Whether a built resume keeps the candidate's layout. Empty when it does: the same shapes, rules
 * and bullets as the file had, every section on the page it began on, no heading alone at the foot
 * of a page, and no more pages than this kind of resume has.
 */
export function verifyBuild(b: Built, maxPages: number): string[] {
  const bad: string[] = [];
  const { before, after } = b;
  // A layout that was not measured is not a layout that was kept: no number, no pass.
  const measured = (m: Measure | undefined) => !!m && [m.pages, m.shapes, m.borders, m.emptyBullets].every((n) => typeof n === "number" && Number.isFinite(n)) && Array.isArray(m.headings);
  if (!measured(before) || !measured(after)) return ["the layout could not be measured"];
  if (before.pages < 1 || after.pages < 1) return ["the layout could not be measured"];
  if (after.shapes !== before.shapes) bad.push(`drawn shapes changed from ${before.shapes} to ${after.shapes}`);
  if (after.borders !== before.borders) bad.push(`rules above or below paragraphs changed from ${before.borders} to ${after.borders}`);
  if (after.emptyBullets > before.emptyBullets) bad.push(`${after.emptyBullets - before.emptyBullets} empty bullet(s) left behind`);
  for (const h of after.headings) {
    const was = before.headings.find((x) => x.text === h.text);
    if (was && h.page > was.page) bad.push(`the section "${h.text}" moved from page ${was.page} to page ${h.page}`);
    if (h.nextPage !== h.page) bad.push(`the heading "${h.text}" is alone at the foot of page ${h.page}`);
  }
  if (after.pages > maxPages) bad.push(`${after.pages} pages, over ${maxPages}`);
  return bad;
}

/** Applies the edits to a copy, keeps the layout as it was, and prints it. The original is not touched. */
export async function wordBuild(docx: string, ops: WordOp[], outPdf: string): Promise<Built> {
  const dir = mkdtempSync(path.join(tmpdir(), "resume-ops-"));
  try {
    const file = path.join(dir, "ops.json");
    writeFileSync(file, JSON.stringify(ops), "utf8");
    const reply = JSON.parse(await runWord(["build", docx, file, outPdf])) as Built;
    return { before: tidy(reply.before), after: tidy(reply.after) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The first JSON object in a writer's reply. */
export function jsonIn(text: string): unknown {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("the writer's reply holds no JSON object");
  return JSON.parse(readableJson(text.slice(a, b + 1)));
}
const readableJson = (s: string) => s.replace(/,\s*([}\]])/g, "$1");

