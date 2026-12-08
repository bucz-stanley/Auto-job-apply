/**
 * The by-hand track: jobs the tool cannot send (an account per employer on Workday, iCIMS and the
 * like, or SmartRecruiters' robot check on every form), prepared for the person to send.
 *
 * `discover` reads and rates these jobs like any other and keeps them as skipped with a reason that
 * starts "by hand:". This file takes the best of them and writes a packet for each, in the job's
 * folder under documents/tailored/: the recruiter resume laid out for the job, a cover letter, and
 * `answer_sheet.md`, the profile's own answers to what such forms ask, with the link. It writes an
 * index of every packet to applications/byhand.md.
 *
 * Nothing here opens a browser, signs in, or sends anything. Every word in a packet comes from the
 * profile or passed the same truth checks as any tailored document.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DISCOVER, JEV, PATHS } from "../config.js";
import { isByHand } from "../discover.js";
import type { JevClient } from "../jev/client.js";
import { fetchPosting } from "../jobs/addJob.js";
import { atsFromUrl, canonicalUrl, jobId, type Job } from "../jobs/normalize.js";
import { entryFor, loadQueue, MAYBE_SENT, mutateQueue, type QueueEntry, type QueueStatus } from "../jobs/queue.js";
import { rateJob } from "../jobs/rate.js";
import { usStatus, type Profile } from "../profile/schema.js";
import { refusalReason, workdayParts } from "../sources/ats/workday.js";
import { documentsFor, tailorJob, type RecruiterReport, type ResumeMode } from "../documents/tailor.js";
import { HttpError } from "../util/http.js";
import { writeAtomic } from "../util/store.js";

const key = (company: string, title: string) => `${company} ${title}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The reason on a job the person sent as a link (`byhand <link>`): on the by-hand track, and given a packet whatever its rating. */
export const SENT_AS_LINK = "by hand: you sent this link to send yourself";
export const sentAsLink = (e: Pick<QueueEntry, "statusReason">) => (e.statusReason ?? "").startsWith(SENT_AS_LINK);

/**
 * The by-hand jobs worth a packet, best first: on the by-hand track, rated as worth applying to or
 * sent by the person as a link, and not already sent (by the queue's own record, or by an application
 * on file for the same employer and role, which catches one sent by hand under another link).
 */
export function byHandCandidates(entries: readonly QueueEntry[], applied: ReadonlyArray<{ company: string; role: string }> = []): QueueEntry[] {
  const sent = new Set([...applied.map((a) => key(a.company, a.role)), ...entries.filter((e) => e.status === "applied" || e.status === "submission_unknown").map((e) => key(e.job.company, e.job.title))]);
  return entries
    .filter((e) => isByHand(e) && (e.fit?.decision === "apply" || sentAsLink(e)) && !sent.has(key(e.job.company, e.job.title)))
    .sort((a, b) => (b.fit?.score ?? 0) - (a.fit?.score ?? 0));
}

/** "USA---North-Carolina---Wilson" reads "USA - North Carolina - Wilson"; "Associate-Specialist--Quality-Control_R428531-1" reads "Associate Specialist, Quality Control". */
export function slugWords(slug: string): string {
  let s = slug;
  try {
    s = decodeURIComponent(slug);
  } catch {
    /* a link with a stray % is read as it is */
  }
  return s
    .replace(/_[A-Z]*-?\d[\w-]*$/, "")
    .split("---")
    .map((part) => part.replace(/--/g, ", ").replace(/-/g, " "))
    .join(" - ")
    .replace(/\s+/g, " ")
    .replace(/[\s,]+$/, "")
    .trim();
}

/** A posting as the person copied it off the page, for a site that will not let the tool read it. */
export type PastedPosting = { text: string; company: string; title?: string; location?: string };

/**
 * The job behind a link, from the person's own copy of the posting. The employer is the one they
 * name; the role and the place, when they do not name them, are read from a Workday link's path.
 */
export function jobFromText(url: string, given: PastedPosting): Job {
  const text = given.text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < DISCOVER.byHand.minPastedChars) throw new Error(`the posting's text is ${text.length} characters, too short to be the whole posting. Copy the whole page (Ctrl+A, Ctrl+C) into the file.`);
  const company = given.company.trim();
  if (!company) throw new Error("name the employer with --company");
  const link = canonicalUrl(url);
  const parts = workdayParts(link)?.path.split("/") ?? [];
  const title = given.title?.trim() || (parts.length ? slugWords(parts[parts.length - 1] ?? "") : "");
  if (!title) throw new Error("name the role with --title: it cannot be read from this link");
  const location = given.location?.trim() || (parts.length > 1 ? slugWords(parts[0] ?? "") : "");
  return {
    id: jobId(link),
    source: "link",
    company,
    title,
    url: link,
    ats: atsFromUrl(link),
    locations: location ? [location] : [],
    postedAt: null,
    terms: [],
    sponsorship: "unknown",
    degrees: [],
    category: null,
    description: text.slice(0, JEV.maxDescriptionChars),
    descriptionSource: "pasted",
  };
}

/** A link the tool could not read. The message says why and what the person can do instead. */
export class LinkUnreadable extends Error {}

/** The posting behind a link, read from its board's own API. A robot check is never worked around: it is named, and the person copies the page. */
async function readLink(url: string): Promise<Job> {
  let why: string;
  try {
    const job = await fetchPosting(url);
    if (job) return job;
    why = "the posting is closed, or this is a board the tool does not read";
  } catch (e) {
    why = e instanceof HttpError && e.status === 429 ? `the site ${refusalReason(e)}` : `reading it failed (${String(e instanceof Error ? e.message : e).slice(0, 120)})`;
  }
  throw new LinkUnreadable(`could not read ${url}: ${why}. Open the link in your browser, copy the whole posting into a text file, and run: npx jev byhand "<link>" --text <file> --company "<employer>"`);
}

/** A job the tool is in the middle of (filling, signing in, waiting on the person) is not taken over by a link. */
const BUSY: readonly QueueStatus[] = ["in_progress", "registering", "awaiting_email_verification", "authenticated", "awaiting_user_action"];

/**
 * One job the person sent as a link: read (or taken from their copy of the page), rated like any
 * job, and put on the by-hand track. A job that was sent, or may have been, is refused.
 */
export async function addByHandLink(jev: JevClient, profile: Profile, url: string, pasted?: PastedPosting): Promise<QueueEntry> {
  const job = pasted ? jobFromText(url, pasted) : await readLink(url);
  const refuse = (e: QueueEntry | undefined) => {
    if (e && MAYBE_SENT.includes(e.status)) throw new Error(`${job.company} | ${job.title} was sent already, or may have been (${e.status}). Nothing was written.`);
    if (e && BUSY.includes(e.status)) throw new Error(`${job.company} | ${job.title} is in the middle of a run (${e.status}). Finish it with /resume first.`);
  };
  refuse(loadQueue().entries.find((e) => e.job.id === job.id));
  const fit = await rateJob(jev, job, profile);
  // Rating took a while, so the entry is merged into the queue as it is now. The person's choice is the reason on record,
  // so a later discover keeps it on the by-hand track and never queues it for a run.
  return mutateQueue((q) => {
    const previous = q.entries.find((e) => e.job.id === job.id);
    refuse(previous);
    const entry: QueueEntry = { ...entryFor(job, fit, null, previous), preFilterReason: null, status: "skipped", statusReason: SENT_AS_LINK, waitingFor: null };
    q.entries = [entry, ...q.entries.filter((e) => e.job.id !== job.id)];
    return entry;
  });
}

const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s*\n\s*/g, " ").trim();
const boardName: Record<string, string> = { smartrecruiters: "SmartRecruiters", workday: "Workday", icims: "iCIMS", taleo: "Taleo", oracle: "Oracle", successfactors: "SuccessFactors" };

/** What the person needs at hand to fill this job's form: the link, the files, and the profile's own answers. */
export function answerSheet(profile: Profile, entry: QueueEntry, files: { resume: string; cover: string | null; coverText: string | null; recruiter?: RecruiterReport | null }, missing: readonly string[] = []): string {
  const j = entry.job;
  const us = usStatus(profile);
  const board = boardName[j.ats] ?? j.ats;
  const lines: string[] = [];
  lines.push(`# ${j.company}: ${j.title}${j.locations.length ? ` (${j.locations.join("; ")})` : ""}`, "");
  lines.push(`Fit score ${entry.fit?.score.toFixed(2) ?? "?"}${j.postedAt ? `, posted ${j.postedAt}` : ""}. Board: ${board}. ${(entry.statusReason ?? "").replace(/^by hand:\s*/, "Why by hand: ")}.`);
  lines.push(`Apply at: ${j.url}`, "");
  lines.push("Files to upload (in this folder):");
  lines.push(`- ${path.basename(files.resume)}: your resume for this job${files.recruiter ? `, ${files.recruiter.pages} page(s)` : ""}`);
  if (files.cover) lines.push(`- ${path.basename(files.cover)}: cover letter for this job`);
  lines.push("");
  lines.push("Steps:");
  lines.push(`1. Open the link and sign in or make an account with ${board} yourself.`);
  lines.push("2. Upload the resume (and the cover letter where there is a box for one). Where the form reads the resume into fields, check each field against this sheet.");
  lines.push("3. Answer from this sheet. A question that is not here, or that asks you to sign or agree to something, is yours to decide.");
  lines.push(`4. Once it is sent: \`npx jev mark ${j.id} --status applied\`, so the record counts it and nothing sends it twice.`, "");
  const reasons = entry.fit?.reasons ?? [];
  if (reasons.length) lines.push("## Why it fits", "", ...reasons.slice(0, 4).map((r) => `- ${r}`), "");
  if (missing.length) lines.push("## What the posting asks for that your profile does not say", "", "Not claimed anywhere in the packet. Be ready to speak to it, never to claim it.", "", ...missing.slice(0, 10).map((m) => `- ${m}`), "");

  lines.push("## Contact", "");
  lines.push(`- Name: ${profile.name.first} ${profile.name.last}${profile.name.preferred ? ` (goes by ${profile.name.preferred})` : ""}`);
  lines.push(`- Email: ${profile.email}`);
  lines.push(`- Phone: ${profile.phone.countryCode} ${profile.phone.national}`);
  const a = profile.address;
  lines.push(`- Address: ${[a.line1, a.line2, `${a.city}, ${a.regionCode} ${a.postalCode}`, a.country].filter(Boolean).join(", ")}`);
  for (const [k, v] of Object.entries(profile.links)) if (v) lines.push(`- ${k.charAt(0).toUpperCase()}${k.slice(1)}: ${v}`);
  lines.push("");

  lines.push("## Work authorization", "");
  lines.push(`- ${profile.workAuthorization.statement}`);
  lines.push(`- Authorized to work in the United States: ${us.authorized ? "Yes" : "No"}`);
  lines.push(`- Will now or in the future require sponsorship (United States): ${us.authorized ? "No" : "Yes"}`);
  lines.push(`- Citizenship: ${profile.workAuthorization.citizenships.join(", ")}`, "");

  lines.push("## Education", "");
  for (const e of profile.education) lines.push(`- ${e.degree}, ${e.field}${e.minor ? ` (minor ${e.minor})` : ""}, ${e.school}, ${e.startMonth}/${e.startYear} to ${e.gradMonth}/${e.gradYear}${e.status === "in_progress" ? " (expected)" : ""}`);
  lines.push("");

  lines.push("## Work history (as on the resume)", "");
  for (const x of profile.experience) lines.push(`- ${x.title}, ${x.company}, ${x.location}: ${x.start} to ${x.current ? "present" : x.end}`);
  lines.push("");

  const p = profile.preferences;
  lines.push("## Availability and preferences", "");
  lines.push(`- Earliest start: ${p.earliestStart}`);
  lines.push(`- Availability: ${p.availability}`);
  lines.push(`- Willing to relocate: ${p.willingToRelocate}`);
  lines.push(`- Remote: ${p.remote}`);
  lines.push(`- Salary expectation: ${p.salaryExpectation || p.salaryIfRequired}`);
  lines.push(`- How did you hear about us: ${p.howDidYouHear}`, "");

  if (profile.answers.length) {
    lines.push("## Your standing answers", "", "| Question | Answer |", "|---|---|");
    for (const s of profile.answers) lines.push(`| ${cell(s.question)} | ${cell(s.answer)} |`);
    lines.push("");
  }

  const d = profile.demographics;
  lines.push("## Voluntary self-identification", "", "Optional on every form. Your profile's answers, if you choose to give them:", "");
  lines.push(`- Gender: ${d.gender}`, `- Race or ethnicity: ${d.ethnicity}`, `- Hispanic or Latino: ${d.hispanicOrLatino}`, `- Veteran: ${d.veteran}`, `- Disability: ${d.disability}`, `- Sexual orientation: ${d.sexualOrientation}`, `- Transgender: ${d.transgender}`, "");

  if (files.coverText) lines.push("## Cover letter text, for a box that takes text", "", files.coverText, "");
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export type HandPacket = { entry: QueueEntry; dir: string; resume: string; cover: string | null; sheet: string; recruiter: RecruiterReport | null; reused: boolean };

/** The index of every packet on file, best first, for applications/byhand.md. */
export function byHandIndex(packets: ReadonlyArray<{ entry: QueueEntry; dir: string; recruiter?: RecruiterReport | null }>, now = new Date()): string {
  const out = [
    "# Jobs to send by hand",
    "",
    `Written ${now.toISOString().slice(0, 16).replace("T", " ")} UTC. The tool cannot send these (an account per employer, or a robot check on every form), so each has a packet ready: a resume and a cover letter for the job, and \`answer_sheet.md\` with your answers and the link. After you send one: \`npx jev mark <id> --status applied\`.`,
    "",
    "| Score | Company | Role | Where | Board | Resume | Packet | Id |",
    "|---|---|---|---|---|---|---|---|",
  ];
  const sorted = [...packets].sort((a, b) => (b.entry.fit?.score ?? 0) - (a.entry.fit?.score ?? 0));
  for (const p of sorted) {
    const j = p.entry.job;
    out.push(`| ${p.entry.fit?.score.toFixed(2) ?? ""} | ${cell(j.company)} | [${cell(j.title)}](${j.url}) | ${cell(j.locations.join("; "))} | ${boardName[j.ats] ?? j.ats} | ${p.recruiter ? `${p.recruiter.pages} p` : ""} | ${p.dir} | ${j.id} |`);
  }
  return `${out.join("\n")}\n`;
}

/** The list with the person's own leads (applications/leads.md) after it, so one file holds everything to send by hand. */
export function withLeads(index: string, file = PATHS.leads): string {
  if (!existsSync(file)) return index;
  const leads = readFileSync(file, "utf8").trim();
  return leads ? `${index}\n${leads}\n` : index;
}

export type ByHandOptions = { count?: number; fresh?: boolean; writer?: boolean; mode?: ResumeMode; log?: (line: string) => void };

/** The resume a packet carries: the recruiter resume, on the pages the profile asks for. */
const packetMode = (profile: Profile): ResumeMode => ({ builder: "recruiter", pages: profile.resumeBuilder?.use === "recruiter" ? profile.resumeBuilder.pages : "auto" });

/** One job's packet: the resume and the cover letter for it (from file when they are current), and its answer sheet. */
export async function writePacket(profile: Profile, e: QueueEntry, opts: { fresh: boolean; writer: boolean; mode?: ResumeMode }): Promise<HandPacket & { missing: string[] }> {
  const d = await tailorJob(profile, e, { cover: true, fresh: opts.fresh, mode: opts.mode ?? packetMode(profile), writer: opts.writer });
  const sheet = path.join(d.dir, "answer_sheet.md");
  writeAtomic(sheet, answerSheet(profile, e, { resume: d.resume, cover: d.cover, coverText: d.coverText, recruiter: d.recruiter ?? null }, d.tailored.keywordsMissing));
  return { entry: e, dir: d.dir, resume: d.resume, cover: d.cover, sheet, recruiter: d.recruiter ?? null, reused: d.reused, missing: d.tailored.keywordsMissing };
}

/** The index of every by-hand packet on file now, for after a run that wrote only some of them. */
export function writeIndexOnFile(profile: Profile, entries: readonly QueueEntry[], applied: ReadonlyArray<{ company: string; role: string }>): string {
  const packets = byHandCandidates(entries, applied).flatMap((entry) => {
    const d = documentsFor(entry.job.id, profile);
    return d ? [{ entry, dir: d.dir }] : [];
  });
  writeAtomic(PATHS.byHand, withLeads(byHandIndex(packets)));
  return PATHS.byHand;
}

/**
 * Writes packets for the best by-hand jobs that do not have one yet (or all of the top ones, with
 * `fresh`), up to `count`, and the index of every packet on file.
 */
export async function prepareByHand(profile: Profile, entries: readonly QueueEntry[], applied: ReadonlyArray<{ company: string; role: string }>, opts: ByHandOptions = {}): Promise<{ made: HandPacket[]; failed: Array<{ entry: QueueEntry; error: string }>; candidates: number; index: string }> {
  const log = opts.log ?? (() => {});
  const count = opts.count ?? DISCOVER.byHand.packetsPerRun;
  const mode: ResumeMode = opts.mode ?? packetMode(profile);
  const candidates = byHandCandidates(entries, applied);
  const made: HandPacket[] = [];
  const failed: Array<{ entry: QueueEntry; error: string }> = [];
  let written = 0;
  for (const e of candidates) {
    // A job whose packet is on file costs nothing to list again; only new packets count against the run's number.
    const onFile = documentsFor(e.job.id, profile);
    const room = written < count;
    if (!room && !onFile) continue;
    try {
      const p = await writePacket(profile, e, { fresh: !!opts.fresh && room, writer: opts.writer !== false, mode });
      if (!p.reused) written++;
      made.push(p);
      // The list is written after every packet, so a run that is stopped partway leaves every finished packet listed.
      writeAtomic(PATHS.byHand, withLeads(byHandIndex(made)));
      log(`${p.reused ? "kept " : "wrote"}  ${e.fit?.score.toFixed(2)}  ${e.job.company} | ${e.job.title}`);
    } catch (err) {
      failed.push({ entry: e, error: err instanceof Error ? err.message : String(err) });
      log(`failed ${e.job.company} | ${e.job.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const index = byHandIndex(made);
  writeAtomic(PATHS.byHand, withLeads(index));
  return { made, failed, candidates: candidates.length, index };
}
