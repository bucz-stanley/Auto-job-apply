/**
 * What goes on a recruiter resume for one job, and in what order. Everything here is chosen from the
 * profile: its own bullets, skills, education, and sentences of its facts, never reworded. The
 * posting decides only the order and which of them make the page.
 *
 * The result is a pool: every item ranked, a core that always prints, and a list of steps, each
 * adding the next most relevant thing (a job's next bullet, a project, the publications). The page
 * fitter (`fit.ts`) takes as many steps as the page count allows.
 */
import { DOCUMENTS } from "../config.js";
import type { Profile } from "../profile/schema.js";
import { prettyMonth } from "./render.js";
import { resumeKindFor } from "./resumeLibrary.js";

const R = DOCUMENTS.recruiter;

export type Emphasis = "analytical" | "synthetic" | "computational" | "nonbench";
export type SectionId = "summary" | "skills" | "experience" | "additional" | "projects" | "education" | "publications" | "honors" | "presentations" | "training" | "service";
export type ExtraSection = "honors" | "presentations" | "training" | "service";

/** The parts of a queue entry selection reads. */
export type JobLike = { job: { company: string; title: string; description?: string | undefined }; fit?: { answers?: Record<string, unknown> } | null };

export type Ranked = { text: string; score: number };
export type Role = { key: string; title: string; org: string; location: string; when: string; start: string; current: boolean; bullets: Ranked[]; score: number; /** Kept to one line for this posting: work training AI models, for a job that is not about it. */ quiet?: boolean };
export type Education = { degree: string; field: string; minor: string; school: string; when: string; details: string[] };
export type Group = { id: string; label: string; items: Ranked[]; score: number };

export type Pool = {
  emphasis: Emphasis;
  /** The jobs that may carry bullets, by date; `lead` are the ones the least resume already shows with bullets. */
  main: Role[];
  lead: Role[];
  additional: Role[];
  projects: Role[];
  groups: Group[];
  education: Education[];
  publications: PubLine[];
  extras: Record<ExtraSection, string[]>;
  /** What the posting asks for that the profile's own words do not hold. Reported, never claimed. */
  missing: string[];
  /** What the posting asks for that the profile does hold. */
  covered: string[];
};

/** What one resume prints, at one level of the pool. */
export type Content = {
  emphasis: Emphasis;
  main: Array<{ role: Role; bullets: string[] }>;
  additional: Array<{ role: Role; bullets: string[] }>;
  projects: Array<{ role: Role; bullets: string[] }>;
  skills: Array<{ label: string; items: string[] }>;
  education: Education[];
  publications: PubLine[];
  extras: Record<ExtraSection, string[]>;
};

export type Step = { what: string; worth: number; apply: (c: Content) => void };

// ------------------------------------------------------------------ words

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const startsWord = (term: string) => new RegExp(`(^|[^a-z0-9])${esc(term.toLowerCase())}`);
const hasTerm = (lowerText: string, term: string) => startsWord(term).test(lowerText);
const STOP = new Set<string>(R.stopWords);
/** Words reduced to their first six letters, so "synthesized" meets "synthesis". */
const stemsOf = (text: string): Set<string> => new Set((text.toLowerCase().match(/[a-z][a-z0-9+#/-]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 6)));

/** Sentences of a text, split after a full stop that ends a sentence (not one inside "Ph.D." or after "Dr."). */
export const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<!\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|vs|al|No|Inc|Ltd|Co|Fig|approx)\.)(?<=(?:[A-Za-z0-9)%"'\]]{2}|\s\d)[.!?])\s+(?=[A-Z0-9(])/)
    .map((s) => s.trim())
    .filter(Boolean);

export type Posting = { text: string; stems: Set<string> };
export const postingOf = (job: JobLike): Posting => {
  const text = `${job.job.title} ${job.job.title} ${job.job.description ?? ""}`.toLowerCase();
  return { text, stems: stemsOf(text) };
};

/** All the profile's own words a resume may draw on, as sentences. */
export function profileSentences(profile: Profile): string[] {
  const skills = [...profile.skills.languages, ...profile.skills.frameworks, ...profile.skills.tools];
  return [
    ...profile.experience.flatMap((e) => e.bullets.flatMap(sentencesOf)),
    ...profile.projects.flatMap((p) => p.bullets.flatMap(sentencesOf)),
    ...profile.facts.flatMap(sentencesOf),
    ...sentencesOf(profile.summary),
    ...skills,
  ];
}

/** The profile's words outside any sentence that denies something ("not GMP"), lower case. What the candidate holds. */
export function heldText(profile: Profile): string {
  const no = new RegExp(R.negation, "i");
  return profileSentences(profile)
    .filter((s) => !no.test(s))
    .join("\n")
    .toLowerCase();
}

// ------------------------------------------------------------------ the job

/**
 * The emphasis of a job: JEV's resume_kind (or the title and posting when the rating predates it),
 * with a job about data, models or computation read as computational.
 */
export function emphasisFor(job: JobLike): Emphasis {
  const answer = (job.fit?.answers?.resume_kind as { choice?: string } | undefined)?.choice;
  const title = job.job.title;
  const description = job.job.description ?? "";
  if (R.computationalTitle.test(title)) return "computational";
  const kind = resumeKindFor(answer, title, description);
  if (kind === "nonbench" && (description.slice(0, 8000).match(R.computationalWords) ?? []).length >= R.computationalMinHits) return "computational";
  return kind;
}

/** Every term the skill groups know, for scoring a bullet against a posting. */
const ALL_TERMS: string[] = [...new Set(R.groups.flatMap((g) => [...g.match]))];

/** How much a line of the profile speaks to this posting and this kind of job. */
export function relevance(text: string, posting: Posting, emphasis: Emphasis): number {
  const lower = text.toLowerCase();
  let shared = 0;
  for (const s of stemsOf(text)) if (posting.stems.has(s)) shared++;
  let score = 0.5 * Math.min(shared, 5);
  for (const term of R.emphasisWords[emphasis]) if (hasTerm(lower, term)) score += 1.5;
  for (const term of ALL_TERMS) if (hasTerm(lower, term) && hasTerm(posting.text, term)) score += 2;
  if (/\d/.test(text)) score += 0.75;
  return score;
}

// ------------------------------------------------------------------ the pool

const span = (start: string, end: string, current: boolean) => `${prettyMonth(start)} to ${current ? "present" : prettyMonth(end)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * One publication as the page prints it. `text` is the whole line; `lead`, `me` and `tail` are the
 * same line cut around the candidate's own name in the author list, so the page can set it in bold.
 * A line with no author list has everything in `lead`.
 */
export type PubLine = { text: string; lead: string; me: string; tail: string };

const plainPub = (text: string): PubLine => ({ text, lead: text, me: "", tail: "" });

/** The author list cut around the candidate's surname: from the surname to the end of that author. */
function markAuthor(authors: string, surname: string): { lead: string; me: string; tail: string } {
  const at = surname ? authors.toLowerCase().indexOf(surname.toLowerCase()) : -1;
  if (at < 0) return { lead: authors, me: "", tail: "" };
  const rest = authors.slice(at);
  const stop = rest.search(/[;]|\s(and|&)\s/);
  const me = (stop < 0 ? rest : rest.slice(0, stop)).trimEnd();
  return { lead: authors.slice(0, at), me, tail: authors.slice(at + me.length) };
}

/**
 * Publications as printed lines: the profile's own list, or a fact of the form "first author in Journal (2024)".
 * `line` is the short form (journal, year, author position); `full` is the whole citation with the
 * authors and the title, when the profile gives a title.
 */
export function publicationsOf(profile: Profile): Array<{ line: string; full: PubLine | null; journal: string; position: string; year: number }> {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (profile.publications?.length) {
    return [...profile.publications]
      .sort((a, b) => b.year - a.year)
      .map((p) => {
        const venue = `${p.journal}, ${p.year}${p.note ? ` (${p.note})` : ""}.`;
        const line = `${venue}${p.position ? ` ${cap(p.position)} author.` : ""}`;
        let full: PubLine | null = null;
        if (p.title) {
          const authors = (p.authors ?? "").trim().replace(/\.$/, "");
          const after = `${authors ? ". " : ""}${p.title.trim().replace(/\.$/, "")}. ${venue}`;
          const cut = markAuthor(authors, profile.name.last);
          full = { text: `${authors}${after}`, lead: cut.lead, me: cut.me, tail: `${cut.tail}${after}` };
        }
        return { line, full, journal: p.journal, position: (p.position ?? "").toLowerCase(), year: p.year };
      });
  }
  const re = new RegExp(R.publicationFact, "gi");
  const out: Array<{ line: string; full: PubLine | null; journal: string; position: string; year: number }> = [];
  for (const f of profile.facts) {
    for (const m of f.matchAll(re)) {
      const position = (m[1] ?? "").toLowerCase();
      const journal = (m[2] ?? "").trim().replace(/^the\s+/i, "");
      const year = Number(m[3]);
      const note = (m[4] ?? "").trim().replace(/^an?\s+/i, "");
      if (!journal || !year) continue;
      out.push({ line: `${journal}, ${year}${note ? ` (${note})` : ""}. ${cap(position)} author.`, full: null, journal, position, year });
    }
  }
  return out.sort((a, b) => b.year - a.year);
}

/**
 * Facts that make a line of an optional section (honors, presentations, training, service). A fact
 * sentence is kept whole. A short sentence that only describes the one before it ("Wrote the
 * proposal.") stays with it. Status, money and preferences never make a line.
 */
export function extrasOf(profile: Profile): Record<ExtraSection, string[]> {
  const out: Record<ExtraSection, string[]> = { honors: [], presentations: [], training: [], service: [] };
  const exclude = new RegExp(R.excludeFact, "i");
  const no = new RegExp(R.negation, "i");
  const forbidden = new RegExp(R.forbiddenClaims, "i");
  const publication = new RegExp(R.publicationFact, "i");
  const titles = profile.experience.map((e) => e.title.toLowerCase().replace(/\s*\(.*\)\s*/g, "").trim()).filter((t) => t.length > 6);
  const kinds = R.factSections.map((k) => ({ section: k.section as ExtraSection, re: new RegExp(k.find, "i") }));
  const seen = new Set<string>();
  for (const fact of profile.facts) {
    let last: { section: ExtraSection; index: number } | null = null;
    for (const s of sentencesOf(fact)) {
      const lower = s.toLowerCase();
      if (exclude.test(s) || no.test(s) || forbidden.test(s) || publication.test(s) || titles.some((t) => lower.includes(t))) {
        last = null;
        continue;
      }
      const kind = kinds.find((k) => k.re.test(s));
      // A plain sentence, no name or number in it past its first word, belongs with the line before it.
      const plain = !/\d/.test(s) && !s.split(/\s+/).slice(1).some((w) => /^[A-Z]/.test(w));
      if (last && plain) {
        const list = out[last.section];
        list[last.index] = `${list[last.index]} ${s}`;
        continue;
      }
      if (!kind || seen.has(lower)) {
        last = null;
        continue;
      }
      seen.add(lower);
      out[kind.section].push(s);
      last = { section: kind.section, index: out[kind.section].length - 1 };
    }
  }
  return out;
}

/** The education entries, most recent first, each with the fact sentences that describe it (dissertation, advisor, focus). */
export function educationOf(profile: Profile): Education[] {
  const detail = new RegExp(R.educationDetail, "i");
  return [...profile.education]
    .sort((a, b) => b.gradYear - a.gradYear || b.gradMonth - a.gradMonth)
    .map((e) => {
      const about = profile.facts.filter((f) => f.includes(e.degree) && f.toLowerCase().includes(e.field.toLowerCase()));
      const details = about.flatMap(sentencesOf).filter((s) => detail.test(s));
      const when = e.status === "in_progress" ? `expected ${MONTHS[e.gradMonth - 1] ?? ""} ${e.gradYear}`.trim() : `${MONTHS[e.gradMonth - 1] ?? ""} ${e.gradYear}`.trim();
      return { degree: e.degree, field: e.field, minor: e.minor ?? "", school: e.school, when, details };
    });
}

/** The skills, grouped and ordered for this job. Techniques come from the profile's own words. */
export function skillGroupsOf(profile: Profile, posting: Posting, emphasis: Emphasis): Group[] {
  const held = heldText(profile);
  const skills = [...profile.skills.languages, ...profile.skills.frameworks, ...profile.skills.tools];
  const groups = new Map<string, { label: string; items: string[] }>();
  const add = (id: string, label: string, item: string) => {
    const g = groups.get(id) ?? { label, items: [] };
    const lower = item.toLowerCase();
    const all = [...groups.values()].flatMap((x) => x.items.map((i) => i.toLowerCase()));
    // "LC-MS" adds nothing next to "LC-MS and LC-MS/MS"; "Preparative HPLC" does add to "HPLC".
    if (all.some((i) => i.includes(lower))) return;
    g.items.push(item);
    groups.set(id, g);
  };
  const usable = R.groups.filter((g) => !("onlyWhen" in g && g.onlyWhen) || new RegExp(String(g.onlyWhen), "i").test(posting.text));
  for (const s of skills) {
    const lower = s.toLowerCase();
    const g = usable.find((x) => x.match.some((t) => hasTerm(lower, t)));
    if (g) add(g.id, g.label, s);
    else add("other", R.otherLabel, s);
  }
  for (const g of usable) for (const t of g.techniques) if (new RegExp(t.find, "i").test(held)) add(g.id, g.label, t.label);

  const order: readonly string[] = R.groupOrder[emphasis];
  // A skill the profile lists leads a technique read from its sentences, unless the posting names the technique.
  const own = new Set(skills.map((x) => x.toLowerCase()));
  const itemScore = (item: string) => {
    const lower = item.toLowerCase();
    let s = (posting.text.includes(lower) ? 3 : 0) + (own.has(lower) ? 0.6 : 0);
    // A technique label read from the profile's sentences moves up only when the posting names it, not on a shared word.
    if (own.has(lower)) for (const st of stemsOf(item)) if (posting.stems.has(st)) s += 0.5;
    for (const term of R.emphasisWords[emphasis]) if (hasTerm(lower, term)) s += 0.5;
    return s;
  };
  return [...groups.entries()]
    .map(([id, g]) => {
      const items = g.items.map((text, i) => ({ text, score: itemScore(text) - i * 0.001 })).sort((a, b) => b.score - a.score);
      const rank = order.indexOf(id) < 0 ? order.length : order.indexOf(id);
      const hits = items.slice(0, 5).reduce((n, x) => n + Math.max(0, x.score), 0);
      return { id, label: g.label, items, score: hits + (order.length - rank) * 2 };
    })
    .sort((a, b) => b.score - a.score);
}

/** What the posting asks for that the profile holds, and what it does not. */
export function keywordReport(profile: Profile, posting: Posting): { covered: string[]; missing: string[] } {
  const held = heldText(profile);
  const covered: string[] = [];
  const missing: string[] = [];
  const terms: Array<{ label: string; find: string }> = [...R.postingTerms, ...R.groups.flatMap((g): ReadonlyArray<{ label: string; find: string }> => g.techniques)];
  for (const t of terms) {
    const re = new RegExp(t.find, "i");
    if (!re.test(posting.text)) continue;
    (re.test(held) ? covered : missing).push(t.label);
  }
  return { covered: [...new Set(covered)], missing: [...new Set(missing)] };
}

/** Months from a "2024-05" start to an end, or to now for a current job. Unreadable dates count as a full year. */
export function monthsIn(start: string, end: string, current: boolean, now = new Date()): number {
  const at = (s: string) => {
    const m = /^(\d{4})-(\d{2})/.exec(s.trim());
    return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
  };
  const a = at(start);
  const b = current || /present|current|now/i.test(end) ? now.getFullYear() * 12 + now.getMonth() : at(end);
  return a === null || b === null ? 12 : Math.max(1, b - a + 1);
}

/** Current jobs first, then the latest start first. */
const byDate = (a: Role, b: Role) => Number(b.current) - Number(a.current) || b.start.localeCompare(a.start);

/** Everything that could go on the resume for this job, ranked. */
export function buildPool(profile: Profile, job: JobLike, emphasis: Emphasis = emphasisFor(job)): Pool {
  const posting = postingOf(job);
  // The posting decides most of the order; the profile's own order, strongest first, decides the rest.
  const rank = (texts: string[]): Ranked[] => texts.map((text, i) => ({ text, score: relevance(text, posting, emphasis) + R.orderPrior * (1 - i / Math.max(1, texts.length)) })).sort((a, b) => b.score - a.score);
  const aiWork = new RegExp(R.aiWorkWords, "i");
  const aiPosting = new RegExp(R.aiPosting, "i").test(posting.text);

  const side = new RegExp(R.sideWork, "i");
  const roles: Role[] = profile.experience.map((e, i) => {
    const bullets = rank(e.bullets);
    const top = (bullets[0]?.score ?? 0) + 0.5 * (bullets[1]?.score ?? 0);
    // A long post weighs more than a short one, and a side contract less than a post.
    const tenure = R.tenureFloor + (1 - R.tenureFloor) * Math.min(1, monthsIn(e.start, e.end, e.current) / R.tenureFullMonths);
    const kind = side.test(`${e.title} ${e.company}`) ? R.sideWorkFactor : 1;
    return { key: `e${i}`, title: e.title, org: e.company, location: e.location, when: span(e.start, e.end, e.current), start: e.start, current: e.current, bullets, score: (top + 0.5 * relevance(e.title, posting, emphasis)) * tenure * kind };
  });
  // Work training AI models leads a resume only for a job about it.
  const leadable = (r: Role) => aiPosting || !r.bullets.some((b) => aiWork.test(b.text));
  const byScore = [...roles].sort((a, b) => b.score - a.score);
  const best = byScore.find(leadable)?.score ?? 0;
  const main: Role[] = [];
  for (const r of byScore) {
    if (main.length >= R.maxMainRoles || !leadable(r) || !r.bullets.length) continue;
    if (r.score >= best * R.mainRoleShare || main.length < R.minMainRoles) main.push(r);
  }
  const lead = main.slice(0, R.coreMainRoles);
  const additional = roles.filter((r) => !main.includes(r)).map((r) => (leadable(r) ? r : { ...r, quiet: true })).sort(byDate);
  main.sort(byDate);

  const projects: Role[] = profile.projects
    .map((p, i) => {
      const bullets = rank(p.bullets);
      const current = !p.end || /present|current|now/i.test(p.end);
      return { key: `p${i}`, title: p.name, org: p.role, location: p.link ? p.link.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : "", when: span(p.start, p.end, current), start: p.start, current, bullets, score: (bullets[0]?.score ?? 0) + 0.5 * relevance(p.name, posting, emphasis) };
    })
    .filter((p) => p.bullets.length)
    .sort((a, b) => b.score - a.score);

  const { covered, missing } = keywordReport(profile, posting);
  return {
    emphasis,
    main,
    lead,
    additional,
    projects,
    groups: skillGroupsOf(profile, posting, emphasis),
    education: educationOf(profile),
    // A bench or computational resume prints the whole citation, title and all; a non-bench one the short form.
    publications: publicationsOf(profile).map((p) => (R.publicationStyle[emphasis] === "full" && p.full ? p.full : plainPub(p.line))),
    extras: extrasOf(profile),
    covered,
    missing,
  };
}

// ------------------------------------------------------------------ levels

/** The least the resume says: the leading jobs with their best bullet, every other job on one line, the leading skill groups, education. */
export function coreContent(pool: Pool): Content {
  const s = R.skillGroups;
  const lead = pool.main.filter((r) => pool.lead.includes(r));
  return {
    emphasis: pool.emphasis,
    main: lead.map((role) => ({ role, bullets: role.bullets.slice(0, 1).map((b) => b.text) })),
    additional: [...pool.additional, ...pool.main.filter((r) => !pool.lead.includes(r))].sort(byDate).map((role) => ({ role, bullets: [] })),
    projects: [],
    skills: pool.groups.slice(0, s.core).map((g) => ({ label: g.label, items: g.items.slice(0, s.coreItems).map((i) => i.text) })).filter((g) => g.items.length),
    education: pool.education.map((e) => ({ ...e, details: [] })),
    publications: [],
    extras: { honors: [], presentations: [], training: [], service: [] },
  };
}

/** Each thing the resume may add past the core, most worth first. Taking the first n steps is level n. */
export function stepsOf(pool: Pool): Step[] {
  const worth = R.sectionWorth[pool.emphasis];
  const all = [...pool.main, ...pool.additional, ...pool.projects].flatMap((r) => r.bullets.map((b) => b.score));
  const max = Math.max(1e-6, ...all);
  const norm = (s: number) => Math.max(0.05, s / max);
  const steps: Step[] = [];
  const roleRank = [...pool.main].sort((a, b) => b.score - a.score);
  pool.main.forEach((role) => {
    const weight = 1 - 0.05 * roleRank.indexOf(role);
    const bulletWorth = (score: number, j: number) => (R.bulletBase + (1 - R.bulletBase) * norm(score)) * weight * R.bulletDecay ** j;
    if (!pool.lead.includes(role)) {
      // A job past the leading ones starts as a line under Additional Experience and moves up with its best bullet.
      const top = role.bullets[0];
      steps.push({
        what: `${role.title} with a bullet`,
        worth: bulletWorth(top?.score ?? 0, 0),
        apply: (c) => {
          c.additional = c.additional.filter((x) => x.role !== role);
          c.main = [...c.main, { role, bullets: top ? [top.text] : [] }].sort((a, b) => byDate(a.role, b.role));
        },
      });
    }
    role.bullets.slice(1, R.maxBulletsPerRole).forEach((b, j) => {
      steps.push({ what: `bullet ${j + 2} of ${role.title}`, worth: bulletWorth(b.score, j + 1), apply: (c) => c.main.find((x) => x.role === role)?.bullets.push(b.text) });
    });
  });
  pool.projects.forEach((p, pi) => {
    const lead = worth.projects * (0.5 + 0.5 * norm(p.bullets[0]?.score ?? 0)) * (1 - 0.1 * pi);
    steps.push({ what: `project ${p.title}`, worth: lead, apply: (c) => void c.projects.push({ role: p, bullets: [p.bullets[0]?.text ?? ""] }) });
    p.bullets.slice(1, R.maxBulletsPerRole).forEach((b, j) => {
      steps.push({ what: `bullet ${j + 2} of ${p.title}`, worth: Math.min(lead, worth.projects * norm(b.score)) * R.bulletDecay ** (j + 1), apply: (c) => c.projects.find((x) => x.role === p)?.bullets.push(b.text) });
    });
  });
  pool.additional.forEach((role) => {
    const b = role.bullets[0];
    if (b && !role.quiet) steps.push({ what: `a bullet for ${role.title}`, worth: worth.additionalBullets * norm(b.score), apply: (c) => c.additional.find((x) => x.role === role)?.bullets.push(b.text) });
  });
  if (pool.publications.length) steps.push({ what: "publications", worth: worth.publications, apply: (c) => void (c.publications = [...pool.publications]) });
  for (const k of ["honors", "presentations", "training", "service"] as const) {
    if (pool.extras[k].length) steps.push({ what: k, worth: worth[k], apply: (c) => void (c.extras[k] = [...pool.extras[k]]) });
  }
  if (pool.education.some((e) => e.details.length)) steps.push({ what: "education details", worth: worth.educationDetails, apply: (c) => void (c.education = pool.education.map((e) => ({ ...e }))) });
  const s = R.skillGroups;
  if (pool.groups.length > s.core || pool.groups.some((g) => g.items.length > s.coreItems)) {
    steps.push({ what: "more skills", worth: worth.skillsFull, apply: (c) => void (c.skills = pool.groups.slice(0, s.full).map((g) => ({ label: g.label, items: g.items.slice(0, s.fullItems).map((i) => i.text) })).filter((g) => g.items.length)) });
  }
  // Stable: two steps of the same worth keep the order they were made in, so a job's bullets stay in rank order.
  return steps.map((st, i) => ({ st, i })).sort((a, b) => b.st.worth - a.st.worth || a.i - b.i).map((x) => x.st);
}

/** The resume at one level: the core and the first `level` steps. */
export function contentAt(pool: Pool, steps: Step[], level: number): Content {
  const c = coreContent(pool);
  for (const st of steps.slice(0, Math.max(0, level))) st.apply(c);
  return c;
}
