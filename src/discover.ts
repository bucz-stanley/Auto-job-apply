/**
 * The discover pipeline: sources → dedupe → pre-filter → describe → rate → queue.
 * No browser involved. Safe to run as often as you like; everything is cached
 * and previously applied jobs keep their status.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { DISCOVER, PATHS, CACHE } from "./config.js";
import { JevClient } from "./jev/client.js";
import { describe } from "./jobs/describe.js";
import { capabilityFor } from "./accounts/capability.js";
import { isScienceTitle, preFilter } from "./jobs/hardFilters.js";
import { isWalled, learnedWalledHosts } from "./jobs/walled.js";
import { dedupe, type Job } from "./jobs/normalize.js";
import { entryFor, KEPT_ON_REDISCOVERY, loadQueue, mutateQueue, sortEntries, type QueueEntry, type QueueFile, type QueueStatus } from "./jobs/queue.js";
import { withStore } from "./util/store.js";

/** Jobs whose earlier rating still stands: a run or a person already settled them. */
const NOT_RERATED: readonly QueueStatus[] = KEPT_ON_REDISCOVERY.filter((s) => s !== "needs_review" && s !== "in_progress");
/** Jobs kept in the queue when their posting is gone from every list: sent, unconfirmed, or waiting on the person or a run. */
const CARRIED_OVER: readonly QueueStatus[] = KEPT_ON_REDISCOVERY.filter((s) => s !== "skipped" && s !== "failed");
import { abroadOf, focusOf, rateJob, scoreFromAnswers, type FitResult } from "./jobs/rate.js";
import { loadRows, saveRows, upsertEntry } from "./log/csv.js";
import { usStatus, type Profile } from "./profile/schema.js";
import type { Answer } from "./jev/types.js";
import { KeyedCache } from "./util/cache.js";
import { fetchAshbyBoard } from "./sources/ats/ashby.js";
import { fetchGreenhouseBoard } from "./sources/ats/greenhouse.js";
import { fetchLeverBoard } from "./sources/ats/lever.js";
import { boardsFromJobs, SCIENCE_BOARDS, SCIENCE_SMARTRECRUITERS_BOARDS, SCIENCE_WORKDAY_BOARDS, type Board } from "./sources/companies.js";
import { fetchWorkdayBoard, workdayOrigin } from "./sources/ats/workday.js";
import { fetchSmartRecruitersBoard } from "./sources/ats/smartrecruiters.js";
import { fetchReadmeSources } from "./sources/githubReadme.js";
import { fetchSimplify } from "./sources/simplify.js";
import { fetchJobsWithPay } from "./sources/jobswithpay.js";
import { importSheet } from "./sources/sheetImport.js";
import { mapLimit } from "./util/http.js";

export const EARLY_CAREER_TITLE = /\b(intern|internship|co-?op|new grad|new graduate|early career|early-career|entry[- ]level|junior|graduate|university|student|campus|associate software|software engineer i\b|engineer i\b|swe i\b)\b/i;

/** A board posting counts as early-career by its title, or by naming the candidate's graduation year. */
export function isEarlyCareerTitle(title: string, gradYear?: number): boolean {
  return EARLY_CAREER_TITLE.test(title) || (gradYear !== undefined && new RegExp(`\\b${gradYear}\\b`).test(title));
}

export type DiscoverOptions = {
  boards?: boolean;
  limit?: number;
  log?: (line: string) => void;
  now?: Date;
  /** The candidate's graduation year: a board title that names it is early-career. */
  gradYear?: number;
  /** Consider postings up to this many days old, for one search. The default is DISCOVER.maxAgeDays, or DISCOVER.scienceMaxAgeDays for a science search. */
  maxAgeDays?: number;
  /** "science" reads the company boards of laboratories and drug makers instead of the software internship lists. */
  focus?: "software" | "science";
  /** Rate again every job this search skipped on an earlier rating, for when the rating questions changed. A job a run or the person decided is never re-rated. */
  rerate?: boolean;
};

export type DiscoverSummary = {
  collected: number;
  unique: number;
  preFiltered: number;
  rated: number;
  /** How many of those ratings came from the cache and cost nothing. */
  reused: number;
  queued: number;
  belowThreshold: number;
  skippedByJev: number;
  jevCostUsd: number;
  jevCalls: number;
  /** Jobs on boards the tool cannot send that pass every other filter and rate as worth applying to: the person sends them (`byhand`). */
  byHand: number;
};

/** The reason a job belongs on the by-hand track, or null: its board is one the tool cannot send, or the code filters turned it down for wanting an account. */
export function byHandWhy(job: Pick<Job, "ats">, reason: string | null): string | null {
  if (DISCOVER.byHand.ats.includes(job.ats)) return `by hand: ${job.ats === "smartrecruiters" ? "SmartRecruiters ends at a robot check" : `${job.ats} needs an account`}`;
  if (reason && DISCOVER.byHand.accountReasons.test(reason)) return `by hand: ${reason}`;
  return null;
}

/** True for a queue entry on the by-hand track. */
export const isByHand = (e: Pick<QueueEntry, "status" | "statusReason">) => e.status === "skipped" && (e.statusReason ?? "").startsWith("by hand:");

export async function collectJobs(opts: DiscoverOptions = {}): Promise<Job[]> {
  const log = opts.log ?? (() => {});
  const jobs: Job[] = [];
  const science = opts.focus === "science";

  // The lists below are software internship and new-grad lists, so a science search does not read them.
  if (!science) {
    const [simplify, readmes, jobsWithPay] = await Promise.all([
      fetchSimplify().catch((e) => {
        log(`[sources] simplify failed: ${String(e)}`);
        return [] as Job[];
      }),
      fetchReadmeSources(),
      fetchJobsWithPay().catch((e) => {
        log(`[sources] jobswithpay failed: ${String(e)}`);
        return [] as Job[];
      }),
    ]);
    log(`[sources] simplify ${simplify.length}, github lists ${readmes.length}, jobswithpay ${jobsWithPay.length}`);
    jobs.push(...simplify, ...readmes, ...jobsWithPay);
  }

  if (existsSync(PATHS.imports)) {
    for (const f of readdirSync(PATHS.imports).filter((f) => f.endsWith(".csv"))) {
      try {
        const imported = importSheet(path.join(PATHS.imports, f));
        log(`[sources] ${f}: ${imported.length} rows`);
        jobs.push(...imported);
      } catch (e) {
        log(`[sources] ${f} failed: ${String(e)}`);
      }
    }
  }

  if (opts.boards !== false) {
    const boards = science ? boardsFromJobs(jobs, SCIENCE_BOARDS) : boardsFromJobs(jobs);
    log(`[sources] polling ${boards.length} company boards`);
    const results = await mapLimit(boards, DISCOVER.fetchConcurrency, (b: Board) =>
      b.ats === "greenhouse" ? fetchGreenhouseBoard(b.slug, b.company)
      : b.ats === "lever" ? fetchLeverBoard(b.slug, b.company)
      : fetchAshbyBoard(b.slug, b.company),
    );
    let fromBoards = 0;
    const failedBoards = results.filter((r) => !r.ok).length;
    if (failedBoards > 0) log(`[sources] ${failedBoards} of ${boards.length} company boards could not be read`);
    // A search that lost many of its boards would rebuild the queue without every job on them. It stops, and the queue stays as it was.
    if (boards.length > 0 && failedBoards / boards.length > DISCOVER.maxBoardFailureShare) {
      throw new Error(`${failedBoards} of ${boards.length} company boards could not be read, so the queue was left as it was. Try again in a few minutes.`);
    }
    results.forEach((r) => {
      if (!r.ok) return;
      const wanted = r.value.filter((j) => (science ? isScienceTitle(j.title) : isEarlyCareerTitle(j.title, opts.gradYear)));
      fromBoards += wanted.length;
      jobs.push(...wanted);
    });
    log(`[sources] boards contributed ${fromBoards} ${science ? "chemistry and science" : "early-career"} postings`);
  }

  // Employers on Workday: those where the person has an account the tool may use, and with the by-hand
  // track on, every one listed (their jobs are then prepared for the person to send). One at a time, paced.
  const byHand = science && DISCOVER.byHand.enabled;
  if (science && opts.boards !== false) {
    const wanted = SCIENCE_WORKDAY_BOARDS.filter((b) => byHand || (capabilityFor(`${workdayOrigin(b)}/`)?.verdict ?? "no") !== "no");
    if (wanted.length) log(`[sources] reading ${wanted.length} Workday employers: ${wanted.map((b) => b.company).join(", ")}`);
    for (const b of wanted) {
      try {
        const read = await fetchWorkdayBoard(b);
        const found = read.jobs.filter((j) => isScienceTitle(j.title));
        if (read.refused && !read.jobs.length) log(`[sources] ${b.company} (Workday) ${read.refused}: its jobs were not read this run`);
        else if (read.refused) log(`[sources] ${b.company}: ${found.length} chemistry and science postings, from a partial read (it stopped early: the employer ${read.refused})`);
        else log(`[sources] ${b.company}: ${found.length} chemistry and science postings`);
        jobs.push(...found);
      } catch (e) {
        log(`[sources] ${b.company} (Workday) failed: ${String(e).slice(0, 120)}`);
      }
    }
  }

  // Companies on SmartRecruiters, for the by-hand track: their forms end at a robot check, so the person sends them.
  if (byHand && opts.boards !== false) {
    let found = 0;
    for (const b of SCIENCE_SMARTRECRUITERS_BOARDS) {
      try {
        const got = (await fetchSmartRecruitersBoard(b)).filter((j) => isScienceTitle(j.title));
        found += got.length;
        jobs.push(...got);
      } catch (e) {
        log(`[sources] ${b.name} (SmartRecruiters) failed: ${String(e).slice(0, 120)}`);
      }
    }
    log(`[sources] SmartRecruiters companies contributed ${found} postings for the by-hand track`);
  }
  return dedupe(jobs);
}

/** What a search decided about one posting. */
export type Decided = { job: Job; fit: FitResult | null; reason: string | null; failed?: string };

/**
 * The queue after a search: every posting the search saw, with what a run or a person decided
 * about it kept, plus every job the search did not see that was sent, is unconfirmed, or waits on
 * someone. A posting that left the lists must stay: dropped, it could come back later as a new job
 * and be applied to twice.
 */
/**
 * What a search found, laid over the queue as it is now. `since` is when the search began: a job
 * the search did not see, which another process added or changed after that (a link applied to, an
 * answer saved in the dashboard), is somebody's work in progress and is kept whatever its status.
 */
export function mergeDecided(current: QueueEntry[], decided: Decided[], since?: string): QueueEntry[] {
  const byId = new Map(current.map((e) => [e.job.id, e]));
  const entries = decided.map((d) => {
    const before = byId.get(d.job.id);
    // A job that was not read again this time keeps the posting text it had: the writer needs it on a retry.
    const job = !d.job.description && before?.job.description ? { ...d.job, description: before.job.description, ...(before.job.descriptionSource ? { descriptionSource: before.job.descriptionSource } : {}) } : d.job;
    const e = entryFor(job as Job, d.fit, d.reason, before);
    // A rating that failed marks a job nobody settled as failed; one a run or a person settled keeps its status.
    if (d.failed && !(before && KEPT_ON_REDISCOVERY.includes(before.status))) {
      e.status = "failed";
      e.statusReason = d.failed;
    }
    return e;
  });
  const seen = new Set(entries.map((e) => e.job.id));
  for (const e of current) if (!seen.has(e.job.id) && (CARRIED_OVER.includes(e.status) || (!!since && e.updatedAt > since))) entries.push(e);
  return sortEntries(entries);
}

/**
 * Writes a search's findings. A search runs for minutes and holds no run lock, since it never
 * touches the browser, so an apply run, the dashboard or a second search may change the queue
 * meanwhile. Nothing the search read at its start is written back: the queue is read again here,
 * under the store lock, the findings are laid over what it holds now, and it is saved whole.
 */
export function writeDecided(decided: Decided[], now: Date, since: string, files: { queue?: string; rows?: string } = {}): QueueFile {
  return withStore(() => {
    const merged = mutateQueue((q) => {
      q.generatedAt = now.toISOString();
      q.entries = mergeDecided(q.entries, decided, since);
      return q;
    }, files.queue);
    let rows = loadRows(files.rows);
    for (const e of merged.entries) rows = upsertEntry(rows, e);
    saveRows(rows, files.rows);
    return merged;
  });
}

export async function discover(profile: Profile, jev: JevClient, opts: DiscoverOptions = {}): Promise<{ queue: QueueFile; summary: DiscoverSummary }> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  // The clock's own time, not the one a test may set: it is compared with the times other processes stamp on what they change.
  const began = new Date().toISOString();
  const previous = loadQueue();
  const prevById = new Map(previous.entries.map((e) => [e.job.id, e]));

  const gradYear = profile.education[0]?.gradYear;
  const focus = opts.focus ?? focusOf(profile);
  const maxAgeDays = opts.maxAgeDays ?? (focus === "science" ? DISCOVER.scienceMaxAgeDays : undefined);
  const all = await collectJobs({ ...opts, focus, ...(gradYear !== undefined ? { gradYear } : {}) });
  const learned = learnedWalledHosts();
  const us = usStatus(profile);
  const collected = all.length;
  log(`[discover] ${collected} unique postings`);

  // What this search decided about each posting. The queue entries are built from these at the end,
  // against the queue as it is then: a search takes minutes, and a run may record outcomes meanwhile.
  const decided: Decided[] = [];
  const kept: Job[] = [];
  // An account board counts when the person has an account there or allowed one, even if today's limit of new accounts is used up.
  const withAccount = (url: string) => (capabilityFor(url)?.verdict ?? "no") !== "no";
  // The by-hand track: jobs the tool cannot send that pass every other rule are rated, not dropped.
  const handTrack = focus === "science" && DISCOVER.byHand.enabled;
  const hand: Array<{ job: Job; why: string }> = [];
  for (const job of all) {
    const reason = preFilter(job, now, (url) => isWalled(url, learned), us, maxAgeDays, withAccount, focus);
    // A Workday job the filters let through is on an employer where the person has an account: the tool sends it.
    const why = handTrack && !(job.ats === "workday" && !reason) ? byHandWhy(job, reason) : null;
    if (why && !preFilter(job, now, () => false, us, maxAgeDays, () => true, focus, true)) hand.push({ job, why });
    else if (reason) decided.push({ job, fit: null, reason });
    else kept.push(job);
  }
  log(`[discover] ${kept.length} pass the code filters, ${decided.length} do not${hand.length ? `, ${hand.length} on boards the tool cannot send` : ""}`);

  // By-hand jobs: a rating already on the record is kept; new ones are rated up to the run's limit.
  let byHandRated = 0;
  if (hand.length) {
    // A job rated before is scored again from the answers JEV gave then, kept on the record (no new call), so a
    // change to the scoring reaches it. Only jobs never rated are read and rated, up to the run's limit.
    const fresh: Array<{ job: Job; why: string }> = [];
    let rescored = 0;
    for (const h of hand) {
      const prev = prevById.get(h.job.id);
      if (prev?.fit) {
        const job = (prev.job.description ? { ...h.job, description: prev.job.description, ...(prev.job.descriptionSource ? { descriptionSource: prev.job.descriptionSource } : {}) } : h.job) as Job;
        decided.push({ job, fit: scoreFromAnswers(job, prev.fit.answers, now, us, focus, abroadOf(profile)), reason: h.why });
        rescored++;
      } else fresh.push(h);
    }
    const take = fresh.slice(0, DISCOVER.byHand.maxRatedPerRun);
    for (const h of fresh.slice(DISCOVER.byHand.maxRatedPerRun)) decided.push({ job: h.job, fit: null, reason: `${h.why} (not rated yet)` });
    log(`[discover] by hand: ${rescored} scored again from their answers on record, reading and rating ${take.length} new postings`);
    const read = await mapLimit(take, DISCOVER.fetchConcurrency, (h) => describe(h.job));
    const handRatings = CACHE.ratings ? new KeyedCache<Record<string, Answer>>(PATHS.ratings) : undefined;
    const rated = await mapLimit(take, DISCOVER.rateConcurrency, async (h, i) => {
      const r = read[i];
      return rateJob(jev, r?.ok ? r.value : h.job, profile, now, handRatings);
    });
    handRatings?.save();
    rated.forEach((r, i) => {
      const h = take[i] as { job: Job; why: string };
      const job = read[i]?.ok ? (read[i] as { ok: true; value: Job }).value : h.job;
      if (r.ok) {
        byHandRated++;
        decided.push({ job, fit: r.value, reason: h.why });
      } else decided.push({ job, fit: null, reason: `${h.why} (rating failed)` });
    });
  }

  // Jobs with a terminal status from an earlier run are not re-rated.
  // With `rerate`, a job the search itself skipped (by its rating, not by a run or the person) is rated again: the questions may have changed since.
  const skippedBySearch = (e: QueueEntry) => e.status === "skipped" && (e.statusReason === (e.fit?.skipReason ?? null) || /^score .* below threshold$/.test(e.statusReason ?? ""));
  const toRate = kept.filter((j) => {
    const prev = prevById.get(j.id);
    if (prev && NOT_RERATED.includes(prev.status) && prev.fit && !(opts.rerate && skippedBySearch(prev))) {
      decided.push({ job: j, fit: prev.fit as FitResult, reason: null });
      return false;
    }
    return true;
  });
  const limited = typeof opts.limit === "number" ? toRate.slice(0, opts.limit) : toRate;
  log(`[discover] fetching ${limited.length} descriptions`);
  const described = await mapLimit(limited, DISCOVER.fetchConcurrency, (j) => describe(j));
  const ready = described.map((r, i) => (r.ok ? r.value : (limited[i] as Job)));

  log(`[discover] rating ${ready.length} with JEV`);
  let done = 0;
  const ratings = CACHE.ratings ? new KeyedCache<Record<string, Answer>>(PATHS.ratings) : undefined;
  const rated = await mapLimit(ready, DISCOVER.rateConcurrency, async (j) => {
    const fit = await rateJob(jev, j, profile, now, ratings);
    done++;
    if (done % 25 === 0) log(`[discover] rated ${done}/${ready.length} (spend $${jev.usage.costUsd.toFixed(4)})`);
    return fit;
  });
  ratings?.save();
  let ratedCount = 0;
  rated.forEach((r, i) => {
    const job = ready[i] as Job;
    if (r.ok) {
      ratedCount++;
      decided.push({ job, fit: r.value, reason: null });
    } else {
      decided.push({ job, fit: null, reason: null, failed: `rating failed: ${String(r.error).slice(0, 120)}` });
    }
  });

  const queue = writeDecided(decided, now, began);

  const summary: DiscoverSummary = {
    collected,
    unique: all.length,
    preFiltered: all.length - kept.length,
    rated: ratedCount,
    reused: ratings?.hits ?? 0,
    queued: queue.entries.filter((e) => e.status === "queued").length,
    belowThreshold: queue.entries.filter((e) => e.fit?.decision === "below_threshold").length,
    skippedByJev: queue.entries.filter((e) => e.fit?.decision === "skip").length,
    jevCostUsd: jev.usage.costUsd,
    jevCalls: jev.usage.calls,
    byHand: queue.entries.filter((e) => isByHand(e) && e.fit?.decision === "apply").length,
  };
  if (hand.length) log(`[discover] by hand: ${byHandRated} rated this run, ${summary.byHand} worth applying to on the record`);
  return { queue, summary };
}
