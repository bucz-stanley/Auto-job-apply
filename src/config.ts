/**
 * Single source of every tunable: paths, thresholds, weights, limits.
 * Nothing else in the codebase hardcodes a number that changes behaviour.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const PATHS = {
  root: ROOT,
  data: path.join(ROOT, "data"),
  profile: path.join(ROOT, "data", "profile.json"),
  profileExample: path.join(ROOT, "data", "profile.example.json"),
  /** The style guide for written answers. data/voice.local.md, when present, is the candidate's own and wins over the shipped one. */
  voice: existsSync(path.join(ROOT, "data", "voice.local.md")) ? path.join(ROOT, "data", "voice.local.md") : path.join(ROOT, "data", "voice.md"),
  bank: path.join(ROOT, "data", "bank.json"),
  bankExample: path.join(ROOT, "data", "bank.example.json"),
  queue: path.join(ROOT, "data", "queue.json"),
  /** Every job the tool considered, with what happened to it. */
  /** The four records a person reads, in one folder at the top of the project: applications/. */
  applications: path.join(ROOT, "applications", "all.csv"),
  /** Only the applications that were sent, newest first. It sits at the top of the folder so it is easy to find. */
  applied: path.join(ROOT, "applications", "applied.csv"),
  /** Answers the writer has given before, kept so the same question is not paid for twice. */
  memory: path.join(ROOT, "data", "memory.json"),
  cache: path.join(ROOT, "data", "cache"),
  /** What every user's runs have taught the tool about sites. Shipped with the repository. */
  knowledgeShipped: path.join(ROOT, "knowledge", "sites.json"),
  /** What this machine's runs have learned since. Merged with the shipped notes on reading. */
  knowledgeLocal: path.join(ROOT, "data", "knowledge.json"),
  /** Left by earlier versions: sites found behind a sign-in. Read once more and folded into the notes above. */
  walledHosts: path.join(ROOT, "data", "cache", "walled-hosts.json"),
  /** JEV's ratings of postings, kept so an unchanged posting is not rated again. */
  ratings: path.join(ROOT, "data", "cache", "ratings.json"),
  /** JEV's field mappings of forms, kept so an unchanged form is not mapped again. */
  plans: path.join(ROOT, "data", "cache", "plans.json"),
  /** Jobs the tool could not finish and left for the person, with the reason and the link. */
  manual: path.join(ROOT, "applications", "manual.csv"),
  /** Applications sent to a company that also wants a take-home assignment: the link and the instructions, for the person to do. */
  takehome: path.join(ROOT, "applications", "takehome.csv"),
  /** Jobs the tool cannot send, prepared for the person: each with its link, its packet folder and its score, best first (`byhand`). */
  byHand: path.join(ROOT, "applications", "byhand.md"),
  /** Leads the person found elsewhere (email alerts, a friend), checked by hand and kept as notes. `byhand` adds them to the end of its list. */
  leads: path.join(ROOT, "applications", "leads.md"),
  /** One sheet of every job waiting for the person to send it, with its link and what is left to do (`src/run/toApply.ts`). Rewritten after every search, apply and byhand run. */
  toApply: path.join(ROOT, "applications", "to-apply.csv"),
  /** The same sheet as an Excel workbook, each row coloured by the age of the posting (`TO_APPLY`). */
  toApplyXlsx: path.join(ROOT, "applications", "to-apply.xlsx"),
  runs: path.join(ROOT, "data", "runs"),
  /** The person's standing instructions for the daily run. Without this file `daily` does nothing. */
  policy: path.join(ROOT, "data", "policy.json"),
  policyExample: path.join(ROOT, "data", "policy.example.json"),
  /** Emails already looked at for replies, and the ones waiting for the person to confirm. */
  inbox: path.join(ROOT, "data", "runs", "inbox.json"),
  /** Boards the daily run leaves alone until a date, because they asked for a human check or refused a burst. */
  boardPauses: path.join(ROOT, "data", "runs", "board-pauses.json"),
  /** Left by the person to ask a daily run that is working to stop after its current application. */
  dailyStop: path.join(ROOT, "data", "runs", "daily.stop"),
  /** What the scheduled run prints. */
  dailyLog: path.join(ROOT, "data", "runs", "daily.log"),
  /** The job-board accounts the person allowed, and the rule for making new ones. No secret is in it. */
  accounts: path.join(ROOT, "data", "accounts.json"),
  accountsExample: path.join(ROOT, "data", "accounts.example.json"),
  /** What the tool remembers about each account between runs: when it last signed in, attempts, a pause after a lockout. */
  accountsState: path.join(ROOT, "data", "runs", "accounts-state.json"),
  /** The Gmail connection: the OAuth client id and the address. The tokens are in the Keychain. */
  gmail: path.join(ROOT, "data", "gmail.json"),
  /** Verification emails already used, so one message never answers two requests. */
  verifications: path.join(ROOT, "data", "runs", "verifications.json"),
  /** Short locks around read-modify-write of the records, and the lock a browser run holds. */
  locks: path.join(ROOT, "data", "runs", "locks"),
  runLock: path.join(ROOT, "data", "runs", "run.lock"),
  jevUsage: path.join(ROOT, "data", "runs", "jev-usage.jsonl"),
  writerUsage: path.join(ROOT, "data", "runs", "writer-usage.jsonl"),
  imports: path.join(ROOT, "data", "imports"),
  /** Tailored resumes and cover letters, one folder per job: documents/tailored/<Company>_<Role>_<job id>/. */
  documents: path.join(ROOT, "documents", "tailored"),
  /** Recruiter resumes printed to look at, never attached: `tailor --preview` writes here and nothing reads it back. */
  tailoredPreview: path.join(ROOT, "documents", "tailored-preview"),
  /** The person's own files, at the top of the project: the resume to send, a transcript, and the tailored pairs under tailored/. */
  documentsDir: path.join(ROOT, "documents"),
  browserScripts: path.join(ROOT, "src", "forms"),
} as const;

/** Loads KEY=value lines from .env into process.env without overriding existing values. */
export function loadEnv(file = path.join(ROOT, ".env")): void {
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export type JevProvider = "typesafe" | "openrouter";

export const JEV = {
  /**
   * Two ways to reach the same model. TypeSafe sells JEV directly; OpenRouter resells it. Both take
   * the same request ({ model, state, questions }) and answer in the same shape. `jevProvider()`
   * picks one from the keys in .env.
   */
  providers: {
    typesafe: {
      name: "TypeSafe",
      endpoint: "https://api.typesafe.ai/v1/systemone",
      model: "jev-1.13.0",
      keyEnv: "TYPESAFE_API_KEY",
      keysUrl: "https://console.typesafe.ai/keys",
    },
    openrouter: {
      name: "OpenRouter",
      endpoint: "https://openrouter.ai/api/alpha/decisions",
      model: "typesafe/jev-1.13",
      keyEnv: "OPENROUTER_API_KEY",
      keysUrl: "https://openrouter.ai/keys",
    },
  },
  /**
   * The list price per input token, $0.042 per million at both providers; output tokens are free.
   * Used for the spend cap and the usage log when a response carries no cost (TypeSafe's never does).
   */
  inputUsdPerToken: 0.042 / 1_000_000,
  /** Context window per the model page. We keep requests well under it. */
  contextTokens: 32_000,
  /** Approximate budget for the job description inside a rating request (chars, ~4 chars per token). */
  maxDescriptionChars: 14_000,
  /** Approximate budget for a page's text when deciding page state. */
  maxPageTextChars: 8_000,
  timeoutMs: 20_000,
  maxRetries: 3,
  retryBaseMs: 500,
  /** Hard stop for one discover run, in USD. The model page lists $0.042 per million input tokens. */
  runSpendCapUsd: 1.0,
} as const;

export const DISCOVER = {
  /** Only postings this fresh are considered. */
  maxAgeDays: 14,
  /** Concurrency for description fetches. */
  fetchConcurrency: 8,
  /** Concurrency for JEV rating calls. */
  rateConcurrency: 6,
  /** Fetch timeout for job pages and ATS APIs. */
  fetchTimeoutMs: 15_000,
  /** A whole company board, with every posting's text, is a big reply: it gets longer than one posting does. */
  boardTimeoutMs: 60_000,
  /**
   * A search that could not read more than this share of the boards it asked is not written to the queue.
   * Rebuilding the queue from what a failing run did read would drop every job on the boards it did not.
   */
  maxBoardFailureShare: 0.2,
  /** How many jobs to surface in the queue per run. */
  queueSize: 150,
  /**
   * Minimum composite score to be queued. Hard rules (work authorization,
   * degree, pay, level) are skips, not scores, so this only trims the long
   * tail of weak matches. The queue is ranked, so the best apply first.
   */
  applyThreshold: 0.3,
  /**
   * Careers sites known to need an account or a login before the form, by hostname fragment.
   * Jobs there are skipped before rating. Sites the apply run finds walled are remembered in
   * data/cache/walled-hosts.json and skipped the same way next time.
   */
  accountWalledHosts: ["eightfold.ai", "careers.microsoft.com", "jobs.intuit.com", "jobs.ea.com"],
  /** Job boards whose forms the page scripts cannot read yet. Their jobs are skipped with that reason. */
  unreadableAts: [] as readonly string[],
  /** Sources that are read from GitHub. Each entry names the raw file and its parser. */
  sources: {
    simplifyInternships:
      "https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json",
    simplifyNewGrad:
      "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json",
    canadianInternships2027:
      "https://raw.githubusercontent.com/negarprh/Canadian-Tech-Internships-2027/main/README.md",
    vanshSummer2027:
      "https://raw.githubusercontent.com/vanshb03/Summer2027-Internships/dev/README.md",
    canadaSummer2027:
      "https://raw.githubusercontent.com/michelleokolie/canada-tech-internships-summer-2027/main/README.md",
    /** JobsWithPay public API: intern and entry-level tech jobs read from company job boards (no key). */
    jobsWithPay: "https://jobswithpay.com/api/v1/jobs/search",
  },
  /** Pages of 40 jobs read from JobsWithPay in one search. */
  jobsWithPayPages: 15,
  /** Science postings stay open longer than internship postings, so a science search looks back further. */
  scienceMaxAgeDays: 45,
  /**
   * Reading an employer's Workday careers page, which answers a search with a page of postings.
   * Workday refuses bursts with a 429, so every request to it waits its turn: one at a time, this
   * long apart, and an employer that refuses is left alone for the rest of the run.
   */
  workday: {
    gapMs: 2_000,
    pageSize: 20,
    maxPagesPerTerm: 2,
    /** What a science search asks each employer for, one search each. A posting's own title is judged afterwards. */
    searchTerms: ["chemist", "scientist", "analytical", "synthetic", "medicinal", "process development", "research associate", "LC-MS", "application scientist"],
  },
  /**
   * Reading a company's postings from SmartRecruiters' public list API. Requests take turns this
   * far apart; a company that refuses is left alone for the run.
   */
  smartrecruiters: {
    gapMs: 1_200,
    pageSize: 100,
    maxPagesPerTerm: 2,
    searchTerms: ["chemist", "scientist", "analytical", "medicinal", "medical writer", "scientific", "research associate"],
  },
  /**
   * The by-hand track, for a science search. Jobs on boards the tool cannot send (an account per
   * employer, or a robot check every time) are not dropped: when they pass every other filter they
   * are read, rated like any job, and kept as skipped with a reason that starts "by hand:". The
   * `byhand` command then writes a packet for the best of them (a resume and a cover letter for the
   * job, and a sheet of the profile's answers) for the person to send. Nothing is sent by the tool.
   *   ats              boards whose jobs go to the by-hand track
   *   accountReasons   code-filter reasons that mean the same thing for a job on another board
   *   maxRatedPerRun   new by-hand jobs rated in one search, so a search stays cheap
   *   packetsPerRun    packets one `byhand` run writes, best first
   */
  byHand: {
    enabled: true,
    ats: ["smartrecruiters", "workday", "icims", "taleo", "oracle", "successfactors"] as readonly string[],
    accountReasons: /needs an account|cannot be read/i,
    maxRatedPerRun: 80,
    packetsPerRun: 12,
    /** A posting the person copied off the page (`byhand <link> --text <file>`) shorter than this is not the whole posting. */
    minPastedChars: 300,
  },
} as const;

/** Composite fit score weights for a science search. They sum to 1. Term and interview style do not apply. */
export const SCIENCE_FIT_WEIGHTS = {
  stackMatch: 0.32,
  experienceMatch: 0.25,
  callbackLikelihood: 0.28,
  levelFit: 0.15,
  termFit: 0,
  interviewPractical: 0,
} as const;

/** A science search is for a candidate who may work in the United States, so other countries rank low. */
export const SCIENCE_LOCATION_MULTIPLIER = {
  vancouver: 0.1,
  canada: 0.1,
  remote: 0.9,
  us: 1.0,
  international: 0.1,
  unclear: 0.7,
} as const;

/** The location multiplier for a job in a region the profile accepts abroad (preferences.abroad). Its own minFit, not this, keeps the bar high. */
export const ABROAD_LOCATION_MULTIPLIER = 1.0;

/** Applied when a posting requires GMP or regulated-lab experience the candidate does not have. They may still apply, so it ranks lower instead of being dropped. */
export const REGULATED_EXPERIENCE_MULTIPLIER = 0.75;

/**
 * Composite fit score. Every component is 0..1 before weighting.
 * Weights sum to 1; location and recency are multipliers applied after.
 */
export const FIT_WEIGHTS = {
  stackMatch: 0.22,
  experienceMatch: 0.18,
  callbackLikelihood: 0.3,
  levelFit: 0.15,
  termFit: 0.1,
  interviewPractical: 0.05,
} as const;

export const LOCATION_MULTIPLIER = {
  vancouver: 1.0,
  canada: 0.92,
  remote: 0.9,
  us: 0.75,
  international: 0.6,
  unclear: 0.7,
} as const;

/** Applied when the posting asks for a graduation date the candidate does not have. They can still apply, so it ranks lower instead of being dropped. */
export const GRADUATION_MISMATCH_MULTIPLIER = 0.6;

/** Recency multiplier: 1.0 for today, decaying linearly to this floor at maxAgeDays. */
export const RECENCY_FLOOR = 0.7;

export const FORM = {
  /** JEV confidence at or above which a mapping is applied without note. */
  autoConfidence: 0.9,
  /** Below this, Claude decides the field by hand. */
  reviewConfidence: 0.5,
  /**
   * Stricter rules for the answers that must be true. A checkbox is ticked at or above `tick` and
   * left at or below `leave`; between the two a person decides. An answer about the right to work
   * whose option is not a plain yes or no needs `authority` confidence. A choice among at most
   * `statementOptions` statements about the person that code cannot check (can you work in the
   * office, yes or no; office, hybrid or remote) is filled at or above `statement`; below it the
   * writer answers from the facts and the standing answers.
   */
  gates: { tick: 0.7, leave: 0.3, authority: 0.85, statement: 0.8, statementOptions: 6 },
  /** An answer this short (or a plain yes or no) must be what the box shows, not merely inside it: "No" is not "Not applicable". */
  shortAnswerChars: 3,
  /** Selects with more options than this are pre-filtered in code before JEV sees them. */
  maxOptionsForJev: 40,
  /** How many lists under a list a dropdown is followed into: a choice that is a heading opens the choices under it. */
  maxListLevels: 2,
  /** How many items of a list of several (skills) are searched for and picked in a box that takes many. */
  maxListPicks: 8,
  /** How many extra copies of an attached file are taken off a form that kept them from earlier visits. */
  maxExtraCopies: 5,
  /** How many screens of a list that only draws the rows in view are gone through, and how many of its choices are named when none fits. */
  maxListScreens: 25,
  maxListed: 120,
  /** How many times a page that grew while its lists were being read is read again before it is planned. */
  rereads: 3,
  /** How many of a form's boxes may be switched off when it is read back before the page counts as not on screen: this many, or this share of its boxes, whichever is more. */
  maxSwitchedOff: 3,
  switchedOffShare: 0.34,
  /** How many times an option's place is read while waiting for two reads in a row to agree, before the click is given up. */
  steadyReads: 6,
  /** How many times a page is read again after a fill, for questions that only appear once another is answered. */
  followUpRounds: 3,
  /**
   * Boards whose form has Experience and Education sections of entries added one at a time, which the
   * tool fills from the profile's jobs and degrees. How long an entry may take to open, to show its
   * suggestions and to save, and the most entries of each kind added.
   */
  entries: { ats: ["smartrecruiters"] as readonly string[], openMs: 6_000, optionMs: 5_000, saveMs: 6_000, maxExperience: 10, maxEducation: 5, budgetMs: 240_000 },
  /**
   * Boards whose Experience and Education sections draw each entry as a block of boxes on the page itself
   * (Workday's Add, then Add Another), filled from the profile's jobs and degrees. How long a new block may
   * take to appear, and how sure JEV must be that an option of the Degree list names the profile's degree.
   */
  panels: { ats: ["workday"] as readonly string[], addMs: 6_000, degreeConfidence: 0.6, budgetMs: 240_000 },  /** The most optional fields that may be left blank because they could not be set. More than this means the fill itself went wrong, and the form is held. */
  maxLeftBlank: 2,
  /** Fields per JEV call. Larger forms are split into several calls. */
  fieldsPerCall: 40,
} as const;

/** Answers JEV already gave to an unchanged question are reused. Turning this off only costs money and time. */
export const CACHE = {
  ratings: true,
  plans: true,
  /** The most form mappings kept. Each is a few kilobytes. */
  maxPlans: 400,
} as const;

/**
 * Where Chrome is usually installed, per system, in the order they are tried. Chromium and, on
 * Windows, Edge speak the same DevTools protocol and are taken when Chrome itself is not there.
 */
export function chromeCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "darwin") {
    const app = "Google Chrome.app/Contents/MacOS/Google Chrome";
    return [`/Applications/${app}`, path.join(env.HOME ?? os.homedir(), "Applications", app), "/Applications/Chromium.app/Contents/MacOS/Chromium"];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return [...roots.map((r) => path.win32.join(r, "Google", "Chrome", "Application", "chrome.exe")), ...roots.map((r) => path.win32.join(r, "Microsoft", "Edge", "Application", "msedge.exe"))];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

/** The browser the runner drives: CHROME_PATH from .env when set, else the first usual place that holds one, else the first usual place, so a message can name it. */
export function findChrome(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): string {
  const asked = (env.CHROME_PATH ?? "").trim();
  if (asked) return asked;
  const candidates = chromeCandidates(platform, env);
  return candidates.find((c) => exists(c)) ?? (candidates[0] as string);
}

export const BROWSER = {
  /** The Chrome binary the fill runner drives over the DevTools protocol. Looked up when it is needed, so CHROME_PATH in .env counts. */
  get chromePath(): string {
    return findChrome();
  },
  /** Local DevTools port of the runner's own Chrome window. */
  port: 9333,
  /** Its profile lives with the other run data, so it is git-ignored and keeps cookies between runs. */
  profileDir: path.join(ROOT, "data", "runs", "chrome-profile"),
  /** Longest wait for a page to load and its form controls to stop changing. */
  settleMs: 15_000,
  /** A form whose labels keep changing is taken as settled once its controls have held still for this many reads. */
  settleCountPolls: 12,
  /** How long a loaded page with no form controls is given before it is read as having no form. */
  emptyPageMs: 6_000,
  /** Longest wait for a dropdown's options to appear after a click or typing. */
  optionsMs: 4_000,
  /** A page that answered with an error is reopened once after this pause. */
  retryAfterMs: 8_000,
  /** The most months a calendar is turned to reach a date. */
  calendarTurns: 48,
  /** Waits before a typed value the page did not keep is put back: once soon, once later. */
  putBackAfterMs: [1_500, 5_000],
  /** Longest wait for a form to finish saving one field to its own server before the next field is set. */
  saveMs: 3_000,
  /** Longest wait for an uploaded resume to reach the form's server. */
  uploadMs: 20_000,
  /**
   * How long a form that has a file on it is left before Submit is clicked. Greenhouse registers an
   * upload in the background after the page already shows the file's name, and a click seconds later
   * is refused with "Resume/CV is required" and a script error. Two forms failed that way when sent
   * seconds after they were filled, and the same form was sent after a minute.
   */
  uploadSettleMs: 45_000,
  /**
   * Sites whose form is built from open shadow roots (web components). A page on one of these gets
   * `src/forms/deepRoots.js`, which lets the page scripts find a control inside a component the way
   * they find one anywhere else. Hostnames, matched as the site itself or a subdomain.
   */
  shadowSites: ["smartrecruiters.com"] as readonly string[],
  /** Longest wait for the page to change after Submit is clicked. */
  submitMs: 12_000,
  /** A page that still looks like the form after that, with no error on it, is given this much longer: some boards take their time to confirm. */
  confirmMs: 20_000,
  pollMs: 150,
} as const;

/**
 * The writer for what JEV cannot type: open questions, and fields it was unsure of.
 * By default it is Claude Code itself, run headless, so it uses the person's own subscription and
 * no API key. With ANTHROPIC_API_KEY in .env the Claude API is called directly instead. A person
 * who works with another model picks it with WRITER_BACKEND: see `writerBackend` below.
 */
export const WRITER = {
  command: "claude",
  model: "claude-sonnet-5-5",
  effort: "low",
  timeoutMs: 180_000,
  /** Job description characters handed to the writer. The posting is most of what each call costs. */
  maxDescriptionChars: 4_000,
  /** Posting characters per job when writing the two sheet notes, where the opening paragraph is enough. */
  maxNoteChars: 1_500,
  /**
   * Where the headless call runs. Claude Code adds the CLAUDE.md of the folder it starts in to every
   * prompt, and this project's CLAUDE.md is about changing the code, not about writing answers.
   * An empty folder outside the project keeps those 1,300 tokens out of every call.
   */
  cwd: path.join(os.tmpdir(), "jev-job-search-writer"),
  /**
   * The candidate's context is cached by the provider. A run reads it again within seconds, so the
   * five-minute cache is enough, and writing to it costs 1.25 times the input price where the
   * one-hour cache costs 2 times.
   */
  env: { FORCE_PROMPT_CACHING_5M: "1" },
  /** The Claude API, used instead of Claude Code when ANTHROPIC_API_KEY is in .env. */
  apiUrl: "https://api.anthropic.com/v1/messages",
  apiVersion: "2023-06-01",
  maxOutputTokens: 4_096,
  /**
   * Claude API prices per million tokens for the model above, only to report what API calls cost.
   * Check them against https://www.anthropic.com/pricing when the model changes.
   */
  apiPricesPerMillion: { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
  /**
   * The Codex CLI, run headless on the person's ChatGPT plan (WRITER_BACKEND=codex). An empty model
   * means the one Codex itself is set to; WRITER_MODEL in .env names another.
   */
  codex: { command: "codex", model: "" },
  /**
   * Any service that speaks OpenAI's chat completions (WRITER_BACKEND=openai): OpenAI, OpenRouter,
   * Gemini's compatible endpoint, or a model on this machine. WRITER_BASE_URL in .env replaces the
   * address, and WRITER_MODEL names the model; there is no default one.
   */
  openai: { baseUrl: "https://api.openai.com/v1" },
} as const;

/** Tailored resumes and cover letters, written per job from the profile and rendered to PDF by the runner's Chrome. */
/**
 * applications/to-apply.xlsx: each row is coloured by how old its posting is, green for new, through
 * yellow at `midDays`, to red at `oldDays` and beyond, so the jobs to send first stand out. The
 * days_old cell takes the full colour; the rest of the row a lighter tint (`rowTint` of the way to
 * white). A row with no posting date is left white.
 */
export const TO_APPLY = {
  midDays: 14,
  oldDays: 35,
  colors: { fresh: [99, 190, 123], mid: [255, 235, 132], old: [248, 105, 107] } as Record<"fresh" | "mid" | "old", readonly [number, number, number]>,
  rowTint: 0.55,
  /** Column widths in the workbook, in Excel's character units, in the sheet's column order. */
  widths: [16, 9, 11, 8, 22, 40, 26, 16, 70, 40, 14, 18],
} as const;

export const DOCUMENTS = {
  /** Writing a resume deserves more thought than finishing a form field. */
  effort: "high",
  /** A second writer pass that reads the first draft as a reviewer and tightens it. Twice the writer calls per job. */
  review: true,
  /** The most skills the tailored resume lists. */
  maxSkills: 14,
  /** Bullets per experience or project entry on the tailored resume, at most. */
  maxBullets: 4,
  /** Pages the resume may run to. A longer one loses its lowest-ranked bullets until it fits. */
  resumePages: 1,
  /** Pages the cover letter may run to. */
  coverPages: 1,
  /**
   * Tailoring one of the candidate's own resume files (`src/documents/resumeLibrary.ts`). The summary
   * may run this much shorter or longer than the candidate's own, so the page does not change; every
   * skill stays, only reordered; and a kind of resume may run to the pages it has.
   */
  library: {
    summaryShrink: 0.25,
    summaryGrow: 0.2,
    wordTimeoutMs: 120_000,
    pages: { analytical: 2, synthetic: 2, nonbench: 1 },
  },
  /**
   * The recruiter resume (`src/documents/recruiter.ts`): laid out by the tool for one job, from the
   * profile's own bullets, skills and facts, fitted to an exact page count by measuring the PDF.
   */
  recruiter: {
    /** Pages when neither the command nor the profile names a number, by the emphasis of the job. */
    pagesByEmphasis: { analytical: 2, synthetic: 2, computational: 2, nonbench: 1 },
    /**
     * When a fitted layout counts as right. Two pages: page one at least `firstPageMin` full and the
     * last page at least `lastPageMin` full. One page: at least `onePageMin` full. Fill is measured
     * from the PDF: the lowest line of text on the page against the printable height. Each step
     * of tighter spacing is charged `densityStepWorth` (a job's best bullet is worth 1), so the
     * least relevant lines give way to air before the type gets dense. `maxRenders` bounds the prints.
     */
    fit: { firstPageMin: 0.93, lastPageMin: 0.12, onePageMin: 0.8, maxRenders: 44, densityStepWorth: 0.4, backoffLevels: 5, stretchFrom: 0.8, stretchAim: 0.975 },
    /**
     * Two pages keep every section whole: a section that starts on page one ends there. When the next
     * section has to move to page two, the gap left at the foot of page one is spread over page one's
     * section and job gaps, each widened by at most this many points.
     */
    stretchMaxGapPt: 12,
    /** A print that fails (a Chrome still holding the print profile) is tried again this many times, after this pause. */
    printRetries: 2,
    printRetryMs: 2000,
    /** Body type never goes under this, whatever the fit. Every density below stays at or above it. */
    minFontPt: 9.5,
    /**
     * Spacing presets, loosest first. The fitter picks one; it never invents a size between them.
     * Points for type and gaps, inches for the margin.
     */
    densities: [
      { fontPt: 10.6, lineHeight: 1.36, marginIn: 0.7, sectionGapPt: 12, entryGapPt: 7.5, bulletGapPt: 2.4 },
      { fontPt: 10.5, lineHeight: 1.32, marginIn: 0.65, sectionGapPt: 10.5, entryGapPt: 6.5, bulletGapPt: 2 },
      { fontPt: 10.3, lineHeight: 1.29, marginIn: 0.6, sectionGapPt: 9.5, entryGapPt: 5.5, bulletGapPt: 1.6 },
      { fontPt: 10.1, lineHeight: 1.26, marginIn: 0.55, sectionGapPt: 8.5, entryGapPt: 5, bulletGapPt: 1.3 },
      { fontPt: 9.9, lineHeight: 1.23, marginIn: 0.5, sectionGapPt: 7.5, entryGapPt: 4.5, bulletGapPt: 1 },
    ],
    /** The summary under the headline: about three lines. The headline: one line. */
    summary: { minChars: 160, maxChars: 400 },
    headlineMaxChars: 110,
    /** A job counts as main experience (with bullets) when it scores this share of the best job; the rest are one line each under Additional Experience. */
    mainRoleShare: 0.3,
    /**
     * How much a job's length counts: a job of `tenureFullMonths` or more scores in full, a shorter one
     * down to `tenureFloor` of its score. Work whose title or employer says it is contract or part-time
     * scores `sideWorkFactor` of its score, so a long research post leads a short side contract.
     */
    tenureFullMonths: 36,
    tenureFloor: 0.6,
    sideWork: "\\b(contract|contractor|part[- ]time|freelance|self[- ]employed)\\b",
    sideWorkFactor: 0.8,
    minMainRoles: 2,
    maxMainRoles: 5,
    /** Main jobs the least resume shows with a bullet; the others start as one line and move up as the page allows. */
    coreMainRoles: 2,
    /**
     * Bullets a main job may show at most, and how fast a job's later bullets lose priority. A bullet is
     * worth `bulletBase` plus the rest of 1 in proportion to its relevance, so even a job's plainer
     * bullets outrank the optional sections. The profile lists a job's strongest bullet first, and
     * `orderPrior` keeps some of that order.
     */
    maxBulletsPerRole: 6,
    bulletDecay: 0.9,
    bulletBase: 0.5,
    orderPrior: 2,
    /** An Additional Experience line drops its location when the line would run longer than this. */
    compactLineChars: 92,
    /** Skills: groups shown and items per group, before and after the "more skills" step. */
    skillGroups: { core: 3, coreItems: 6, full: 5, fullItems: 10 },
    /** How much an optional section is worth next to a job's best bullet (1), by emphasis. */
    sectionWorth: {
      analytical: { projects: 0.55, publications: 0.85, honors: 0.4, presentations: 0.35, training: 0.25, service: 0.3, skillsFull: 0.5, additionalBullets: 0.3, educationDetails: 0.45 },
      synthetic: { projects: 0.5, publications: 0.9, honors: 0.4, presentations: 0.35, training: 0.2, service: 0.3, skillsFull: 0.5, additionalBullets: 0.3, educationDetails: 0.45 },
      computational: { projects: 1.1, publications: 0.6, honors: 0.35, presentations: 0.3, training: 0.55, service: 0.25, skillsFull: 0.6, additionalBullets: 0.45, educationDetails: 0.45 },
      nonbench: { projects: 0.85, publications: 0.5, honors: 0.4, presentations: 0.5, training: 0.35, service: 0.45, skillsFull: 0.55, additionalBullets: 0.55, educationDetails: 0.4 },
    },
    /** Section order on the page, by emphasis. A section with nothing in it is left out. */
    sectionOrder: {
      analytical: ["summary", "skills", "experience", "education", "publications", "projects", "additional", "honors", "presentations", "training", "service"],
      synthetic: ["summary", "skills", "experience", "education", "publications", "projects", "additional", "honors", "presentations", "training", "service"],
      computational: ["summary", "skills", "projects", "experience", "education", "publications", "training", "additional", "honors", "presentations", "service"],
      nonbench: ["summary", "skills", "experience", "additional", "projects", "education", "publications", "presentations", "service", "honors", "training"],
    },
    /**
     * How publications print, by emphasis: "full" is the whole citation (authors with the candidate's
     * name in bold, title, journal, year) when the profile gives a title; "short" is journal, year and
     * author position. A non-bench reader wants to see that there are papers, not read them.
     */
    publicationStyle: { analytical: "full", synthetic: "full", computational: "full", nonbench: "short" } as Record<"analytical" | "synthetic" | "computational" | "nonbench", "full" | "short">,
    /** Section headings: the standard names an applicant tracking system looks for. */
    headings: {
      summary: "Summary", skills: "Skills", experience: "Experience", additional: "Additional Experience", projects: "Projects", education: "Education",
      publications: "Publications", honors: "Honors and Awards", presentations: "Presentations", training: "Additional Training", service: "Leadership and Service",
    },
    /**
     * What tells the emphasis of a job beyond JEV's resume_kind: a title or a posting about data,
     * models or computation is a computational job.
     */
    computationalTitle: /\b(data scien|machine learning|\bml\b|computational|cheminformatic|bioinformatic|informatics|modell?ing|\bai\b|data engineer|statistic)/i,
    computationalWords: /\b(python|machine learning|deep learning|neural network|cheminformatics|qsar|data science|statistical model|modell?ing|rdkit|scikit-learn|pytorch|sql)\b/gi,
    computationalMinHits: 4,
    /**
     * Words that mark a text as one kind of chemistry, for scoring a bullet against the emphasis.
     * Matched without case, on word starts.
     */
    emphasisWords: {
      analytical: ["hplc", "uplc", "lc-ms", "ms/ms", "hrms", "nmr", "uv-vis", "fluorescence", "chromatograph", "characteriz", "impurit", "method", "spectroscop", "mass spec", "purity", "quantum yield", "tlc", "gc-ms", "instrument"],
      synthetic: ["synthes", "route", "multi-step", "organometallic", "coupling", "purif", "flash chromatography", "recrystalli", "scale", "medicinal", "protac", "conjugate", "ligand", "design", "peptide", "library", "schlenk", "glovebox", "degrader"],
      computational: ["python", "qsar", "machine learning", "dataset", "featuriz", "model", "rdkit", "fingerprint", "cross-validation", "neural", "statistic", "wilcoxon", "bootstrap", "pipeline", "computational", "cheminformatic", "data"],
      // Consulting, analytics and customer-facing work want a scientist who turns data into an answer and owns it, so data work counts here too.
      nonbench: ["present", "collaborat", "train", "mentor", "teach", "communicat", "review", "author", "rubric", "feedback", "requirement", "writ", "proposal", "client", "customer", "stakeholder", "evaluat", "benchmark", "python", "pipeline", "dataset", "data", "analysis", "model", "owns", "built"],
    },
    /** Short words that carry no meaning when a bullet is matched to a posting. */
    stopWords: [
      "with", "from", "that", "this", "used", "using", "into", "their", "they", "them", "have", "will", "your", "about", "other", "which", "while", "such", "each", "within", "across",
      "including", "work", "working", "experience", "ability", "strong", "skills", "role", "team", "teams", "years", "year", "must", "preferred", "required", "candidate", "position",
      "company", "help", "more", "than", "also", "well", "both", "next", "data", "results", "based", "level",
    ],
    /**
     * Skill groups. A skill from the profile goes to the first group one of whose `match` words it
     * contains. A technique is listed only when its `find` pattern matches the profile's own words in
     * a sentence that does not deny it, so a technique a collaborator used is not one the candidate
     * claims. `onlyWhen` keeps a group off a resume unless the posting matches it.
     */
    groups: [
      {
        id: "analytical", label: "Analytical",
        match: ["hplc", "uplc", "lc-ms", "ms/ms", "hrms", "nmr", "uv-vis", "fluorescence spectro", "gc", "spectroscop", "chromatograph", "mass spec", "ftir", "titration"],
        techniques: [
          { label: "1H and 13C NMR", find: "\\b1h and 13c nmr\\b" }, { label: "2D NMR", find: "\\b2d nmr\\b" }, { label: "MS/MS fragmentation", find: "ms/ms fragmentation" },
          { label: "Photolysis quantum yields", find: "photolysis quantum yield" }, { label: "TLC", find: "\\btlc\\b" }, { label: "GC-MS", find: "\\bgc-ms\\b" }, { label: "FTIR", find: "\\bftir\\b" },
        ],
      },
      {
        id: "synthesis", label: "Synthesis and Purification",
        match: ["synthes", "schlenk", "glovebox", "flash", "recrystalli", "peptide"],
        techniques: [
          { label: "Multi-step synthesis", find: "multi-step\\b[^.]{0,40}synthes" }, { label: "Organometallic synthesis", find: "organometallic[^.]{0,30}synthes" },
          { label: "Schlenk line technique", find: "schlenk line" }, { label: "Glovebox technique", find: "glove ?box" }, { label: "Suzuki-Miyaura cross-coupling", find: "suzuki-miyaura cross-coupling" },
          { label: "Solid-phase peptide synthesis", find: "solid-phase peptide synthesis" }, { label: "Flash chromatography", find: "flash chromatography" },
          { label: "Preparative HPLC", find: "preparative[^.]{0,30}hplc" }, { label: "Recrystallization", find: "recrystalli[sz]ation" }, { label: "PROTAC degraders", find: "\\bprotac degraders?\\b" },
          { label: "Milligram to multi-gram scale", find: "milligram to multi-gram scale" },
        ],
      },
      {
        id: "biology", label: "Biology and Assays",
        match: ["cell culture", "assay", "elisa", "transfection", "western blot", "pcr"],
        techniques: [
          { label: "Compound potency in cultured cells", find: "potency in cultured [^.]{0,30}cells" }, { label: "Plasmid transfection", find: "plasmid transfection" },
          { label: "Dose-response analysis", find: "dose-response" },
        ],
      },
      {
        id: "computational", label: "Computational and Data",
        match: ["python", "sql", "pandas", "numpy", "scikit", "rdkit", "matplotlib", "seaborn", "jupyter", "git", "conda", "pytorch", "tensorflow", "machine learning"],
        techniques: [
          { label: "QSAR", find: "\\bqsar\\b" }, { label: "Machine learning", find: "\\bmachine learning\\b" }, { label: "Graph neural networks", find: "graph neural network" },
          { label: "Molecular fingerprints", find: "morgan[^.]{0,30}fingerprints|molecular fingerprints" }, { label: "Cross-validation", find: "cross-validation" },
          { label: "Bootstrap confidence intervals", find: "bootstrap confidence intervals?" }, { label: "Curated datasets", find: "curated a [^.]{0,40}dataset" },
        ],
      },
      {
        id: "software", label: "Scientific Software and Databases",
        match: ["chemdraw", "scifinder", "reaxys", "pubchem", "chembl", "excel", "notebook", "lims", "benchling", "spotfire", "empower", "chromeleon", "mestrenova", "topspin"],
        techniques: [],
      },
      {
        id: "communication", label: "Communication and Leadership",
        match: [],
        techniques: [
          { label: "Trained and mentored researchers", find: "trained and mentored" }, { label: "Presented results to collaborators", find: "presents results[^.]{0,40}collaborators" },
          { label: "Teaching", find: "\\bteaches\\b|teaching assistant" }, { label: "Conference poster", find: "presented a poster[^.]{0,120}conference" },
        ],
      },
      {
        id: "ai", label: "AI Model Evaluation", onlyWhen: "\\b(llms?|large language models?|model evaluations?|benchmarks?|ai training|rubrics?)\\b",
        match: [],
        techniques: [
          { label: "LLM benchmarks", find: "benchmark questions|benchmark large language models|llm benchmarks" }, { label: "Evaluation rubrics", find: "evaluation rubrics" },
          { label: "Model evaluation", find: "model evaluation|assesses model outputs" },
        ],
      },
    ],
    /** A skill from the profile that fits no group. */
    otherLabel: "Other Tools",
    /** Which skill groups lead, by emphasis, before the posting's own words move one up. */
    groupOrder: {
      analytical: ["analytical", "synthesis", "computational", "software", "biology", "communication", "ai", "other"],
      synthetic: ["synthesis", "analytical", "biology", "software", "computational", "communication", "ai", "other"],
      computational: ["computational", "ai", "analytical", "synthesis", "software", "communication", "biology", "other"],
      nonbench: ["communication", "ai", "software", "computational", "analytical", "synthesis", "biology", "other"],
    },
    /** A fact sentence about a degree that may print under it: the dissertation, the advisor, the focus. */
    educationDetail: "^(dissertation|thesis|advisor|adviser|focus)\\b",
    /**
     * What a posting may ask for that the candidate may not hold. Listed as missing (never claimed)
     * when the posting has it and the profile's own words do not, outside a sentence that denies it.
     */
    postingTerms: [
      { label: "GMP", find: "\\bc?gmp\\b" }, { label: "GLP", find: "\\bglp\\b" }, { label: "ICH guidelines", find: "\\bich\\b" }, { label: "Method validation", find: "method validation|validated methods?" },
      { label: "GC", find: "\\bgc\\b|gas chromatography" }, { label: "GC-MS", find: "\\bgc-ms\\b" }, { label: "Karl Fischer", find: "karl fischer" }, { label: "Dissolution testing", find: "dissolution" },
      { label: "ICP-MS", find: "icp-ms" }, { label: "Capillary electrophoresis", find: "capillary electrophoresis|\\bce-sds\\b" }, { label: "SEC", find: "\\bsec\\b|size[- ]exclusion" },
      { label: "Protein purification", find: "protein purification" }, { label: "Mammalian cell culture", find: "mammalian cell culture|\\bcho cells?\\b" }, { label: "Bioreactors", find: "bioreactor" },
      { label: "ELISA", find: "\\belisa\\b" }, { label: "SPR", find: "\\bspr\\b|surface plasmon" }, { label: "Empower", find: "\\bempower\\b" }, { label: "LIMS", find: "\\blims\\b" },
      { label: "PyTorch", find: "pytorch" }, { label: "Deep learning", find: "deep learning" }, { label: "Cloud computing", find: "\\baws\\b|\\bgcp\\b|\\bazure\\b" },
      { label: "Process scale-up", find: "scale-up|kilo lab|pilot plant" }, { label: "Regulatory filings", find: "\\bind\\b filing|\\bcmc\\b|regulatory submission" },
      { label: "Sales or customer-facing experience", find: "\\bquota\\b|pre-sales|customer-facing" }, { label: "Protein design", find: "protein design" },
    ],
    /** A sentence with one of these is a denial, and never counts as the candidate having the thing it names. */
    negation: "\\b(not|never|no|does not|did not|without)\\b",
    /**
     * Facts that may become a line of an optional section, by what the sentence says, tried in this
     * order. A fact sentence that matches `excludeFact` (status, money, preferences, tools used to
     * write) never goes on a resume.
     */
    factSections: [
      { section: "presentations", find: "\\b(presented|poster|talks?|seminar|symposium|thesis defense)\\b" },
      { section: "service", find: "\\b(founder|founded|member of|committee|club|chapter|organi[sz]ed|volunteer|teaching assistant)\\b" },
      { section: "honors", find: "\\b(fellowship|scholar|scholarship|award|prize|grant\\b|supplement|honors college|dean's list|fellow\\b)" },
      { section: "training", find: "\\b(summer school|coursework|course|certificat|workshop|bootcamp)\\b" },
    ],
    excludeFact: "\\b(salary|citizen|visa|sponsor|relocat|speaks|natively|french|spanish|claude|chatgpt|interested|open to|mention this|years of research|family|minimum of)\\b",
    /** Summary sentences from the profile that are about the search, not the work, and stay off a resume. */
    excludeSummary: "\\b(citizen|visa|sponsor|looking for|seeking|open to|relocat|returning|remote work)\\b",
    /** Publications written as "first author in Journal (2024)" in the profile's facts. */
    publicationFact: "\\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|co-first|corresponding|senior|middle)\\s+author\\s+in\\s+([^,(]+?)\\s*\\((\\d{4})(?:,\\s*([^)]*))?\\)",
    /**
     * Claims a resume never makes in words the writer chose: regulated-laboratory experience, and work
     * training AI models when the posting is not about it.
     */
    forbiddenClaims: "\\b(c?gmp|glp|gxp|21 cfr|part 11|regulated (?:lab|laboratory|environment|setting)|validated under)\\b",
    aiWorkWords: "\\b(llms?|large language models?|ai training|model evaluation|benchmarks?|rubrics?|ai models?)\\b",
    aiPosting: "\\b(llms?|large language models?|generative ai|genai|model evaluations?|evaluat\\w* (?:ai|language) models?|benchmarks?|ai training|rlhf|foundation models?|ai models?)\\b",
  },
  /**
   * What a cover letter that runs over is printed with instead, tried in order until it fits: a
   * little less type and margin each time. The words are never cut to fit.
   */
  coverCompact: [
    "@page{margin:0.7in 0.85in} body{font-size:10.5pt;line-height:1.38}",
    "@page{margin:0.6in 0.8in} body{font-size:10pt;line-height:1.32} p{margin:0 0 8px}",
  ],
  /** Paper for the PDFs, in inches. US Letter; A4 is 8.27 by 11.69. */
  paper: { width: 8.5, height: 11 },
  /** How long one headless Chrome print may take. */
  printTimeoutMs: 30_000,
  /** How long to wait for a print's Chrome to exit after it is stopped, before moving on without it. */
  printExitWaitMs: 5_000,
  /** Tries, half a second apart, to remove a print's own Chrome profile folder while Chrome's helpers let go of it. */
  printProfileRemoveTries: 20,
  /** A print's own Chrome profile folder left behind (Chrome still held it) is removed by a later print after this long. */
  printProfileStaleMs: 60 * 60_000,
  /** The stock templates shipped with the tool, and where a person's own go. */
  templatesShipped: path.join(ROOT, "src", "documents", "templates"),
  templatesLocal: path.join(ROOT, "documents", "templates"),
  /** Which template is in use, kept in data/. */
  activeTemplate: path.join(ROOT, "data", "template.json"),
  /**
   * Phrases that mark a letter as machine-written. A cover letter that uses one is sent back once to
   * be rewritten in the person's own register, and refused if it still does. Matched without case.
   */
  machinePhrases: [
    "i am writing to", "i would like to apply", "i am excited", "i'm excited", "i am thrilled", "i'm thrilled", "i am passionate", "passionate about", "i believe i would", "i am confident that", "great fit", "perfect fit", "strong fit",
    "resonates", "resonate with", "leverage", "utilize", "furthermore", "moreover", "additionally", "in conclusion", "in today's", "fast-paced", "cutting-edge", "innovative", "dynamic", "impactful",
    "world-class", "best-in-class", "delve", "tapestry", "journey", "seamless", "robust", "spearheaded", "synergy", "eager to contribute", "contribute to your team", "hone my skills", "hit the ground running", "thrive",
    "unique opportunity", "i look forward to hearing", "not only", "testament to", "deeply", "truly", "it is worth noting", "skill set", "wealth of experience",
  ],
  /**
   * The longest a cover letter sentence may run, in words, and the shortest and longest letter. A
   * letter that reads as one the candidate wrote runs 300 to 480 words over five or six paragraphs.
   */
  maxSentenceWords: 40,
  minLetterWords: 300,
  maxLetterWords: 480,
  /** Words that may be capitalized in a sentence without being a claim about the candidate. */
  plainWords: ["I", "A", "An", "The", "My", "In", "At", "On", "For", "With", "And", "As", "To", "Of", "This", "That", "It", "We", "You", "Your", "Our", "If", "When", "While", "After", "Before", "Over", "Since", "Through", "Then", "There", "Here", "What", "Which", "Who", "How", "Why", "Yes", "No", "Dear", "Hi", "Hello", "Sincerely", "Best", "Regards", "Thank", "Thanks", "Team", "Hiring", "Manager", "Regarding", "Re", "U.S", "US", "USA"],
} as const;

/** Reading the mailbox for replies to applications (`src/mail/status.ts`). */
export const INBOX = {
  /** How many days back a run looks, and how many emails it reads at most. */
  days: 7,
  maxMessages: 60,
  /** How much of an email JEV is shown, when the rules cannot name it: its subject and Gmail's own preview, cut to these lengths. */
  subjectChars: 160,
  snippetChars: 240,
  /** JEV's answer is taken only at or above this confidence. Under it the email waits for the person. */
  jevConfidence: 0.8,
  /** A company name shorter than this is too common a word to match on. */
  minCompanyChars: 4,
  clockSkewMs: 10 * 60_000,
} as const;

/**
 * The daily run (`src/run/daily.ts`). No rate is known to be safe, so these are set to look like
 * one careful person: few applications, spread over boards and employers, minutes apart, and a
 * full stop at the first signs that a board is asking whether a person is there.
 */
export const DAILY = {
  /** Applications a day when the policy names no number, and the most a policy or a flag may ask for. */
  target: 15,
  maxTarget: 25,
  /** Applications to one job board in a day. */
  perBoard: 8,
  /** Applications to one employer in a day, and forms open or unconfirmed with one employer at once. */
  perEmployerPerDay: 1,
  openPerEmployer: 2,
  /** The pause between two submissions to one board: a random time between these two. */
  gapMs: [3 * 60_000, 6 * 60_000],
  /** Boards that asked for a human check in one run before the whole run stops. */
  challengesStopRun: 2,
  /** Jobs one run opens at most, whatever became of them. */
  maxAttempts: 30,
  /** Longest one run lasts. */
  maxMinutes: 90,
  /** The most JEV may cost in a day before the run stops, when the policy names no number. */
  jevBudgetUsd: 0.5,
  /** The name the scheduled run is registered under with macOS, and the time it runs when none is given. */
  label: "com.jev-job-search.daily",
  /** The same on Linux (a systemd user timer and its service) and on Windows (a task in Task Scheduler). */
  systemdUnit: "jev-job-search-daily",
  windowsTask: "jev-job-search daily",
  at: "09:00",
} as const;

/** Signing in to job boards the person has an account on, and making an account where they allowed it (`src/accounts/`). */
export const ACCOUNTS = {
  /** The name every secret is kept under in the Keychain, the keyring or Credential Manager. */
  keychainService: "jev-job-search",
  /** The one password used for employer accounts, set with `jev accounts password`. */
  passwordItem: "accounts-password",
  /** How long a password the tool makes for a new account is. */
  generatedLength: 24,
  /** How long the window that asks for the password waits for the person, in seconds, and how many times it asks again after a password that misses a rule. */
  askSeconds: 300,
  askRounds: 3,
  /** Sign-in tries per account per day. A wrong password is never retried; this bounds everything else (a sign-in before and after an email verification is two). */
  maxLoginAttempts: 3,
  /** How many times the tool asks a board to send its verification email again. */
  maxResends: 1,
  /** Steps one sign-in may take before it is handed to the person. */
  maxSteps: 16,
  /** New employer accounts per day when the person set no number of their own. */
  maxNewAccountsPerDay: 3,
  /** The pause after a click on a sign-in page before the page is read again. */
  stepMs: 2_500,
  /** Reads after a click on Sign In or Create Account, while the page has neither moved nor said anything. */
  settleReads: 6,
  /** Extra time a form on an account board gets, for the sign-in and the verification email, on top of RUN.fillTimeoutMs. */
  signInBudgetMs: 240_000,
  /** Reads of a page the sign-in does not know before it is handed to the person: a page still drawing itself gets this many. */
  unknownReads: 4,
  /** What the boards the tool supports ask of a new account's secret (Workday's rules). Only these rules are ever printed, never the secret. */
  mustHave: { minLength: 8, digit: true, lower: true, upper: true, special: true },
} as const;

/** Reading the person's Gmail, with their consent, for the email a board sends to prove an inbox is theirs (`src/mail/`). */
export const GMAIL = {
  scope: "https://www.googleapis.com/auth/gmail.readonly",
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  apiUrl: "https://gmail.googleapis.com/gmail/v1/users/me",
  clientSecretItem: "gmail-client-secret",
  refreshTokenItem: "gmail-refresh-token",
  /** How long `gmail connect` waits for the person to finish Google's consent page. */
  consentWaitMs: 5 * 60_000,
  /** The waits between looks for a verification email. The total is how long a board gets to send it. */
  pollMs: [5_000, 8_000, 12_000, 15_000, 20_000, 30_000, 30_000],
  /** A verification email older than the request by more than this is not the one asked for. */
  clockSkewMs: 60_000,
  /** A verification request is given up after this long. */
  requestTtlMs: 15 * 60_000,
  /** Messages looked at per poll. More than one fresh match is ambiguous and is refused. */
  maxResults: 5,
  timeoutMs: 20_000,
} as const;

/** Help for the person when a form waits on them (`src/run/assist.ts`). */
export const ASSIST = {
  /** Post a notification on the desktop. */
  notify: true,
  /** For an emailed human-check code, open the person's own mail at a search for it. The tool reads no mail for this. */
  openMail: true,
  mailSearchBase: "https://mail.google.com/mail/u/0/#search/",
} as const;

/** What a child process may inherit from the environment. Keys and passwords are not on the list, so no child ever sees one. */
export const CHILD_ENV = {
  allow: [
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
    "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "__CF_USER_TEXT_ENCODING", "DISPLAY",
    // A Linux desktop: the session a window, a notification or the keyring is reached through.
    "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS",
    // Windows: where the system, the person's folders and programs are. A program does not start without them.
    "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "USERNAME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles",
    // Without it Windows PowerShell searches the disk for its modules on every start: 18 seconds in place of a third of one, measured.
    "PSModulePath",
  ],
} as const;

/** The environment for a child process: the allowed names only, plus what the caller adds on purpose. */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of CHILD_ENV.allow) if (process.env[k] !== undefined) out[k] = process.env[k];
  return { ...out, ...extra };
}

/** How files are written and locked (`src/util/store.ts`). */
export const STORE = {
  /** How long a command waits for another command's write to finish. */
  lockWaitMs: 15_000,
  lockPollMs: 25,
  /** How many times replacing a file is tried again on Windows while another process has it open. */
  renameRetries: 40,
  /** A write lock older than this was left by a process that hung. */
  lockStaleMs: 60_000,
  /** A run lock older than this was left behind: no run lasts this long. */
  runStaleMs: 6 * 60 * 60_000,
} as const;

/** The dashboard: a page on your own machine that reads the records and lets you change a status by hand. */
export const REPORT = {
  port: 4545,
  /** The statuses the page lets a person set, in the order they are offered. */
  statuses: ["applied", "needs_review", "queued", "skipped", "blocked", "failed"],
} as const;

/**
 * Which provider JEV is reached through. JEV_PROVIDER in .env decides when it names one. Otherwise
 * TypeSafe when TYPESAFE_API_KEY is set, else OpenRouter when OPENROUTER_API_KEY is set. Null when
 * neither key is there.
 */
export function jevProvider(): JevProvider | null {
  const asked = (process.env.JEV_PROVIDER ?? "").trim();
  if (asked === "typesafe" || asked === "openrouter") return asked;
  if (process.env.TYPESAFE_API_KEY?.trim()) return "typesafe";
  if (process.env.OPENROUTER_API_KEY?.trim()) return "openrouter";
  return null;
}

export type WriterBackend = "claude-code" | "api" | "codex" | "openai";
const WRITER_BACKENDS: readonly WriterBackend[] = ["claude-code", "api", "codex", "openai"];

/**
 * Who writes. Claude Code runs headless on the person's own subscription and is the default. With
 * ANTHROPIC_API_KEY in .env the Claude API is called directly and billed to that key.
 * WRITER_BACKEND in .env picks one on purpose: "claude-code", "api" (the Claude API), "codex" (the
 * Codex CLI on a ChatGPT plan) or "openai" (any service that speaks OpenAI's chat completions).
 * A name that is none of these is a mistake in .env, and is said so instead of guessed around.
 */
export function writerBackend(): WriterBackend {
  const asked = (process.env.WRITER_BACKEND ?? "").trim().toLowerCase();
  if (asked) {
    if ((WRITER_BACKENDS as readonly string[]).includes(asked)) return asked as WriterBackend;
    throw new Error(`WRITER_BACKEND in .env is "${asked}". It can be ${WRITER_BACKENDS.join(", ")}, or empty.`);
  }
  return process.env.ANTHROPIC_API_KEY ? "api" : "claude-code";
}

/** The model the writer runs on: WRITER_MODEL from .env when set, else the backend's own. Empty for Codex means the model Codex is set to. */
export function writerModel(backend: WriterBackend = writerBackend()): string {
  const asked = (process.env.WRITER_MODEL ?? "").trim();
  if (asked) return asked;
  if (backend === "codex") return WRITER.codex.model;
  if (backend === "openai") throw new Error("WRITER_BACKEND=openai needs WRITER_MODEL in .env: the name of the model at that service.");
  return WRITER.model;
}

/** Where WRITER_BACKEND=openai sends its calls, and the key it sends. A model on this machine needs no key. */
export function writerApi(): { baseUrl: string; key: string } {
  return { baseUrl: (process.env.WRITER_BASE_URL ?? "").trim().replace(/\/+$/, "") || WRITER.openai.baseUrl, key: (process.env.WRITER_API_KEY ?? "").trim() };
}

/** What the writer is called in what the tool prints, and whether its calls are billed per token to a key. */
export function writerName(backend: WriterBackend = writerBackend()): { name: string; how: string; billed: boolean } {
  if (backend === "api") return { name: "Claude", how: "the Claude API, billed to your key", billed: true };
  if (backend === "codex") return { name: "Codex", how: "Codex on your ChatGPT plan", billed: false };
  if (backend === "openai") return { name: "The writer", how: `${(process.env.WRITER_MODEL ?? "").trim() || "a model"} at ${writerApi().baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}, billed to your key`, billed: true };
  return { name: "Claude", how: "Claude Code on your subscription", billed: false };
}

/** The answer memory: what the writer already answered, reused instead of asked again. */
export const MEMORY = {
  enabled: true,
  /** JEV's confidence that a new question asks for the same thing as a remembered one, at or above which the remembered answer is used. */
  sameQuestionConfidence: 0.9,
  /** Remembered questions shown to JEV per open field, closest wording first. */
  candidates: 5,
  /** Share of the shorter question's words the two must have in common before JEV is asked at all. */
  minWordOverlap: 0.3,
} as const;

/** What `doctor` checks against. */
export const DOCTOR = {
  minNodeMajor: 22,
  /** Most job boards refuse a larger resume. */
  maxResumeBytes: 5_000_000,
  /** A queue older than this is worth refreshing before a run: postings close. */
  staleQueueHours: 24,
} as const;

export const RUN = {
  /** How many queued jobs `discover` lists when it is done. */
  listed: 50,
  /**
   * Forms the runner fills side by side, one tab each. One means one job at a time: open, fill, send,
   * close, next. That is the cleanest to watch and the fastest per form, because no tab waits for the
   * window; the documents for the next job are written while this one is being filled.
   */
  fillConcurrency: 1,
  /** Of those, how many may be on the same site at once, and the pause between opening two forms there. Job boards throttle bursts. */
  perHostConcurrency: 1,
  /** Sites that save every field to their server as it changes, and rate-limit bursts: one form at a time, with a longer pause. */
  gentleHosts: ["ashbyhq.com"],
  gentleGapMs: 3_000,
  /** The pause before a submission to a site that has answered a burst with an emailed code before. */
  submitGapAfterCodeMs: 15_000,
  /** The pause between two submissions to the same site. A burst of applications from one person reads as a robot; one form at a time is most of the pacing already. */
  submitGapMs: 5_000,
  /** Longer pauses for sites that react to bursts. Greenhouse asked for an emailed code on 7 of 13 forms sent within minutes. */
  submitGapByHost: { "greenhouse.io": 90_000 } as Record<string, number>,
  /** The most forms one run takes from the same employer. The rest stay queued for another run. */
  perEmployerPerRun: 3,
  /** The pause between two submissions to the same employer, so several of its roles do not arrive within a minute. */
  employerGapMs: 8 * 60_000,
  /** The most pages of one form the tool will walk. A form that goes on longer is left for the person. */
  maxPages: 8,
  /** How long `resume` watches one waiting form for the person to finish it. */
  resumeWaitMs: 5 * 60_000,
  /** How long `apply` on a job the person named waits at a sign-in for them to sign in, before it leaves the page open and moves on. */
  signInWaitMs: 5 * 60_000,
  /** A form kept open for the person is given up after this long: its session has usually expired by then. */
  waitingExpiryHours: 12,
  /**
   * The most forms left open in the window at once, waiting for the person: filled and not sent, or
   * held at a robot check, a code or a sign-in. Each is a live page that holds its memory until it is
   * closed, and a dozen of them ran a laptop with 12 GB out of memory. At the limit a run opens no
   * further form: the rest go back to the queue and the run names them. 0 means no limit.
   */
  maxOpenForms: 8,
  /** How long an abandoned fill is given to stop before its form is tried again. */
  abortGraceMs: 5_000,
  /** How many times a form is opened and filled when values did not land. The second go comes when the other forms are done, with the window to itself. */
  fillAttempts: 2,
  /** How much of a page's own text `inspect --text` prints. */
  inspectChars: 12_000,
  /** How many times the writer is asked about one page: once, then again with what did not land and why, as long as a round changes something. */
  resolveRounds: 3,
  /** How many times a page whose Next did not move the form is put right, or pressed again, before the form is left for the person. */
  nextRetries: 2,
  /** Longest one form may take to open and fill. A page that never settles is recorded as blocked instead of holding up the run. */
  fillTimeoutMs: 180_000,
  /**
   * Longest the documents for one job may take to write (a resume through Word, a cover letter, the
   * writer's checks). They are written before the fill's own time starts, since they take minutes and
   * are not the form being slow.
   */
  documentsTimeoutMs: 600_000,
  /** Forms handed to the writer at once. */
  writerConcurrency: 3,
  hostGapMs: 1_000,
} as const;
