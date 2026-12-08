/** Workday's public posting endpoint, the one its own careers page reads. No auth, one posting at a time. */
import { z } from "zod";
import { DISCOVER } from "../../config.js";
import { getJson, HttpError, postJson } from "../../util/http.js";
import { canonicalUrl, jobId, type Job } from "../../jobs/normalize.js";
import { htmlToText } from "../../util/text.js";

const WorkdayPosting = z.object({
  jobPostingInfo: z.object({
    title: z.string(),
    jobDescription: z.string().default(""),
    location: z.string().default(""),
    additionalLocations: z.array(z.string()).default([]),
    startDate: z.string().optional(),
    canApply: z.union([z.string(), z.boolean()]).optional(),
    externalUrl: z.string().optional(),
  }),
  hiringOrganization: z.object({ name: z.string().default("") }).default({ name: "" }),
});

/**
 * The parts of a Workday posting link: the employer, its careers site and the posting's own path.
 * https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Toronto/Software-Intern_R123
 */
export function workdayParts(url: string): { origin: string; tenant: string; site: string; path: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const tenant = /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i.exec(u.hostname)?.[1];
  const m = /^\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)\/job\/(.+?)(?:\/apply(?:\/[A-Za-z]+)?)?\/?$/.exec(u.pathname);
  if (!tenant || !m?.[1] || !m[2]) return null;
  return { origin: u.origin, tenant: tenant.toLowerCase(), site: m[1], path: m[2] };
}

const apiUrl = (p: { origin: string; tenant: string; site: string; path: string }) => `${p.origin}/wday/cxs/${p.tenant}/${p.site}/job/${p.path}`;

/** A legal entity's name as a company name: "207 Acme Technology Canada ULC" reads "Acme Technology Canada ULC". */
const companyName = (legal: string, tenant: string) => legal.replace(/^\d+\s+/, "").trim() || tenant.charAt(0).toUpperCase() + tenant.slice(1);

/** One posting by its link. Null when the link is not a Workday posting, or the posting is closed or gone. */
export async function fetchWorkdayPosting(url: string): Promise<Job | null> {
  const parts = workdayParts(url);
  return parts ? workdayJob(await getJson(apiUrl(parts), { cacheMs: 20 * 60_000, gate: gateFor(parts.origin) }), url) : null;
}

/** What Workday says about a posting, as a job. Null for a reply that is not a posting, or a posting that takes no applications. */
export function workdayJob(raw: unknown, url: string): Job | null {
  const parts = workdayParts(url);
  if (!parts) return null;
  const p = WorkdayPosting.safeParse(raw);
  if (!p.success || String(p.data.jobPostingInfo.canApply ?? "true").toLowerCase() === "false") return null;
  const info = p.data.jobPostingInfo;
  // The link is kept as it was given, less the apply step, so the same posting from a list gets the same id.
  const link = canonicalUrl(url.replace(/\/apply(\/[A-Za-z]+)?\/?(?=$|[?#])/, ""));
  const description = htmlToText(info.jobDescription);
  return {
    id: jobId(link),
    source: `workday:${parts.tenant}`,
    company: companyName(p.data.hiringOrganization.name, parts.tenant),
    title: info.title.trim(),
    url: link,
    ats: "workday",
    locations: [...new Set([info.location, ...info.additionalLocations].filter(Boolean))],
    postedAt: info.startDate && /^\d{4}-\d{2}-\d{2}/.test(info.startDate) ? info.startDate.slice(0, 10) : null,
    terms: [],
    sponsorship: "unknown",
    degrees: [],
    category: null,
    description,
    descriptionSource: description ? "api" : "none",
  };
}

/** The words of one posting, for rating. */
export async function fetchWorkdayJob(url: string): Promise<string | null> {
  const parts = workdayParts(url);
  if (!parts) return null;
  try {
    const p = WorkdayPosting.safeParse(await getJson(apiUrl(parts), { cacheMs: 6 * 60 * 60_000, gate: gateFor(parts.origin) }));
    return p.success ? htmlToText(p.data.jobPostingInfo.jobDescription) || null : null;
  } catch {
    return null;
  }
}


/**
 * Workday answers a burst with a 429, and some employers put a robot check in front of the search
 * (also a 429, with Cloudflare's `cf-mitigated: challenge`). Every live request to one employer's host
 * takes its turn: one at a time, `DISCOVER.workday.gapMs` apart. A host that has said 429 is left alone
 * for the rest of the run, so one refusal is never followed by a hundred more. A robot check is never
 * worked around: that employer is simply not read.
 */
const turns = new Map<string, Promise<void>>();
const lastRequest = new Map<string, number>();
const refused = new Map<string, { challenge: boolean }>();

/** Why an employer's host refused the tool, in words for the person. */
export const refusalReason = (e: Pick<HttpError, "challenge">) => (e.challenge ? "put up a robot check for the tool" : "asked for fewer requests (429)");

export function workdayRefused(origin: string): boolean {
  return refused.has(origin);
}

/** Forgets what the gate has seen: for a test, and for a run that starts afresh. */
export function resetWorkdayGate(): void {
  turns.clear();
  lastRequest.clear();
  refused.clear();
}

export function gateFor(origin: string, gapMs: number = DISCOVER.workday.gapMs) {
  return async function gate<T>(run: () => Promise<T>): Promise<T> {
    const before = turns.get(origin) ?? Promise.resolve();
    const result = before.then(async () => {
      const before = refused.get(origin);
      if (before) throw new HttpError(`${origin} ${refusalReason(before)}; left alone for this run`, 429, origin, before.challenge);
      const wait = (lastRequest.get(origin) ?? 0) + gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await run();
      } catch (e) {
        if (e instanceof HttpError && e.status === 429 && !refused.has(origin)) refused.set(origin, { challenge: e.challenge });
        throw e;
      } finally {
        lastRequest.set(origin, Date.now());
      }
    });
    turns.set(origin, result.then(() => undefined, () => undefined));
    return result;
  };
}

/** An employer's Workday careers site, as the careers page itself addresses it. */
export type WorkdayBoard = { tenant: string; dc: number; site: string; company: string };

export const workdayOrigin = (b: Pick<WorkdayBoard, "tenant" | "dc">) => `https://${b.tenant}.wd${b.dc}.myworkdayjobs.com`;

const SearchReply = z.object({
  total: z.number().default(0),
  jobPostings: z
    .array(
      z.object({
        title: z.string(),
        externalPath: z.string(),
        locationsText: z.string().default(""),
        postedOn: z.string().default(""),
      }),
    )
    .default([]),
});

/** "Posted Today", "Posted Yesterday", "Posted 5 Days Ago", "Posted 30+ Days Ago" as a date. Null when it says nothing. */
export function postedDate(text: string, now: Date = new Date()): string | null {
  const day = (back: number) => new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10);
  if (/today/i.test(text)) return day(0);
  if (/yesterday/i.test(text)) return day(1);
  const m = /(\d+)\+?\s*days?\s*ago/i.exec(text);
  return m?.[1] ? day(Number(m[1])) : null;
}

/** A search result as a job. The posting's words are read later, one posting at a time, only for the ones worth rating. */
export function workdaySearchJob(raw: { title: string; externalPath: string; locationsText: string; postedOn: string }, board: WorkdayBoard, now: Date = new Date()): Job {
  const link = canonicalUrl(`${workdayOrigin(board)}/en-US/${board.site}${raw.externalPath}`);
  return {
    id: jobId(link),
    source: `workday:${board.tenant}`,
    company: board.company,
    title: raw.title.trim(),
    url: link,
    ats: "workday",
    // "2 Locations" says nothing about where; the posting's own page does, when it is read.
    locations: /^\d+\s+locations?$/i.test(raw.locationsText.trim()) ? [] : [raw.locationsText.trim()].filter(Boolean),
    postedAt: postedDate(raw.postedOn, now),
    terms: [],
    sponsorship: "unknown",
    degrees: [],
    category: null,
    description: "",
    descriptionSource: "none",
  };
}

/** What reading one employer gave: the postings, and why the reading stopped early when it did. */
export type WorkdayRead = { jobs: Job[]; refused: string | null };

/**
 * The postings an employer's careers page lists for each search term, a few pages deep, without
 * duplicates. Requests are gated one at a time (see `gateFor`). A refused employer gives what was
 * read before the refusal, and says why it was refused, so a refusal never reads as "no jobs".
 */
export async function fetchWorkdayBoard(
  board: WorkdayBoard,
  opts: { terms?: readonly string[]; now?: Date; cacheMs?: number; gapMs?: number } = {},
): Promise<WorkdayRead> {
  const terms = opts.terms ?? DISCOVER.workday.searchTerms;
  const now = opts.now ?? new Date();
  const cacheMs = opts.cacheMs ?? 20 * 60_000;
  const origin = workdayOrigin(board);
  const url = `${origin}/wday/cxs/${board.tenant}/${board.site}/jobs`;
  const gate = gateFor(origin, opts.gapMs);
  const seen = new Map<string, Job>();
  for (const term of terms) {
    for (let page = 0; page < DISCOVER.workday.maxPagesPerTerm; page++) {
      const offset = page * DISCOVER.workday.pageSize;
      let reply: z.infer<typeof SearchReply>;
      try {
        const raw = await postJson<unknown>(url, { appliedFacets: {}, limit: DISCOVER.workday.pageSize, offset, searchText: term }, { cacheMs, gate });
        // A wrong site, or an employer that refuses the public search, answers with an error body, not postings: that is not "no jobs".
        if (raw && typeof raw === "object" && "errorCode" in raw) throw new Error(`${board.company} on Workday refused the search (${String((raw as { errorCode: unknown }).errorCode)})`);
        reply = SearchReply.parse(raw);
      } catch (e) {
        if (e instanceof HttpError && e.status === 429) return { jobs: [...seen.values()], refused: refusalReason(e) };
        throw e;
      }
      for (const r of reply.jobPostings) {
        const job = workdaySearchJob(r, board, now);
        if (!seen.has(job.id)) seen.set(job.id, job);
      }
      if (offset + DISCOVER.workday.pageSize >= reply.total || reply.jobPostings.length < DISCOVER.workday.pageSize) break;
    }
  }
  return { jobs: [...seen.values()], refused: null };
}
