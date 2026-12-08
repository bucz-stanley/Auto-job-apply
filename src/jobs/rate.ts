/**
 * The fit rating. One JEV call per job with every question the pipeline
 * might need (speculative fan-out). Code turns the typed answers into a
 * composite score, hard skips, and human-readable reasons.
 */
import {
  FIT_WEIGHTS,
  GRADUATION_MISMATCH_MULTIPLIER,
  LOCATION_MULTIPLIER,
  RECENCY_FLOOR,
  DISCOVER,
  REGULATED_EXPERIENCE_MULTIPLIER,
  ABROAD_LOCATION_MULTIPLIER,
  SCIENCE_FIT_WEIGHTS,
  SCIENCE_LOCATION_MULTIPLIER,
} from "../config.js";
import type { JevClient } from "../jev/client.js";
import { choice, noul, score, scoreToUnit } from "../jev/questions.js";
import type { Answer, ChoiceAnswer, NoulAnswer, Questions, ScoreAnswer } from "../jev/types.js";
import { monthName, sponsorshipLater, usStatus, type Profile } from "../profile/schema.js";
import { inEurope, locationTier, type LocationTier } from "./hardFilters.js";
import { ageDays, type Job } from "./normalize.js";
import { hashOf, type KeyedCache } from "../util/cache.js";

const LEVELS5 = ["None", "Weak", "Partial", "Strong", "Near exact"];

/** The term criteria, worded for the candidate's own graduation year so the same code serves any class. */
function termCriteria(gradMonth: number, gradYear: number): Record<string, string> {
  const grad = `${monthName(gradMonth)} ${gradYear}`;
  return {
    summer: `Summer ${gradYear} internship or co-op (roughly May to August ${gradYear})`,
    new_grad: `Full-time role a candidate graduating in ${grad} could start by mid ${gradYear}`,
    winter: `Winter or Spring ${gradYear} term (January to April ${gradYear})`,
    earlier: `Fall ${gradYear - 1} or starts before January ${gradYear}`,
    other: "A different term, rolling with no term stated, or unclear",
  };
}

/** What a search looks for, from the profile. A profile that does not say looks for software roles. */
export function focusOf(profile: { preferences?: { searchFocus?: "software" | "science" | undefined } }): "software" | "science" {
  return profile.preferences?.searchFocus ?? "software";
}

export type Abroad = { regions: "europe"[]; minFit: number };

/** The regions abroad the profile accepts, and the fit a job there must reach. Undefined when it accepts none. */
export function abroadOf(profile: { preferences?: { abroad?: Abroad | undefined } }): Abroad | undefined {
  return profile.preferences?.abroad;
}

/** True when the job is outside North America in a region the profile accepts. */
function acceptedAbroad(job: Job, tier: LocationTier, abroad: Abroad | undefined): boolean {
  return !!abroad && tier === "international" && abroad.regions.includes("europe") && inEurope(job.locations);
}

/** Every question for one posting, with the term and graduation wording taken from the profile. */
export function fitQuestions(profile: Pick<Profile, "education"> & { preferences?: { searchFocus?: "software" | "science" | undefined } }): Questions {
  if (focusOf(profile) === "science") return SCIENCE_QUESTIONS;
  const edu = profile.education[0];
  const month = edu?.gradMonth ?? 4;
  const year = edu?.gradYear ?? new Date().getUTCFullYear() + 1;
  return {
    ...FIT_QUESTIONS,
    term: choice("Which term or start does this posting target?", termCriteria(month, year)),
    graduation_excluded: noul(`Does the posting require a graduation date or year of study that a candidate graduating in ${monthName(month)} ${year} does not meet?`, {
      true: `It names a graduation window, class year or "returning to school after" rule that excludes ${monthName(month)} ${year}`,
      false: `No graduation requirement is stated, or ${monthName(month)} ${year} fits it`,
    }),
  };
}

export const FIT_QUESTIONS: Questions = {
  is_software_role: noul("Is this a software engineering or software developer role (writing application, backend, frontend, mobile, infrastructure or platform code)?", {
    true: "The day-to-day work is writing software",
    false: "Hardware, data science, analytics, product, research, IT support, or anything else",
  }),
  level: choice("What level is this posting?", {
    internship: "Internship, co-op, student or work term",
    new_grad: "New grad, early career, entry level, or junior with 0 to 2 years",
    experienced: "Requires 3 or more years of professional experience, or is mid, senior or staff",
    other: "Unclear or not a job posting",
  }),
  is_unpaid: noul("Does the posting say the role is unpaid, volunteer, or for academic credit only?"),
  needs_advanced_degree: noul("Does the posting require (not merely prefer) a Master's degree or PhD?"),
  work_auth: choice("What does the posting require for work authorization?", {
    canada_ok: "Canadian work authorization is enough, or the role is in Canada with no restriction stated",
    us_sponsors: "The role is in the United States and the posting says sponsorship is available or possible",
    us_no_sponsorship: "The role is in the United States and the posting says no sponsorship, or must be authorized without sponsorship",
    us_citizenship_required: "US citizenship, a security clearance, or ITAR eligibility is required",
    remote_global: "Remote and open to candidates in any country",
    unclear: "Not stated and not inferable",
  }),
  term: choice("Which term or start does this posting target?", termCriteria(4, new Date().getUTCFullYear() + 1)),
  graduation_excluded: noul("Does the posting require a graduation date or year of study the candidate does not meet?"),
  returning_student_required: noul("Does the posting require the candidate to return to school after the internship?"),
  stack_match: score("How well does the candidate's technical stack match what the posting asks for?", LEVELS5),
  experience_match: score("How well does the candidate's experience level and background match what the posting asks for?", LEVELS5),
  location_tier: choice("Where is the role?", {
    vancouver: "Vancouver or the Lower Mainland, BC",
    canada: "Elsewhere in Canada",
    remote: "Remote, and not restricted to the United States",
    us: "In the United States, or remote restricted to the United States",
    international: "Outside Canada and the United States",
    unclear: "Not stated",
  }),
  interview_practical: noul("Does the posting describe a practical interview process (take-home, pair programming, project review, or AI tools permitted) rather than algorithm puzzles?"),
  callback_likelihood: score("Given everything, how likely is this candidate to be invited to interview if they apply?", [
    "Very unlikely", "Unlikely", "Possible", "Likely", "Very likely",
  ]),
  needs_account: noul("Does applying require creating an account or logging in on the company's own careers portal (as opposed to a single form)?"),
  requires_references: noul("Does the posting say references are required with the application?"),
};

/**
 * The questions for a science search. The keys the score reads are the same as above, so one scoring
 * path serves both. Term, graduation and interview style are left out: they do not apply to a
 * candidate with a doctorate looking for a permanent role.
 */
export const SCIENCE_QUESTIONS: Questions = {
  is_target_role: noul(
    "Is this a role a PhD chemist could do and would plausibly be hired for: analytical, synthetic, medicinal, process or computational chemistry, cheminformatics, data science for chemistry or life sciences, a non-bench scientific role such as scientific data curation, applications or technical support, or solution consulting, a customer-facing science role (field application, application or solutions scientist, pre-sales or forward-deployed scientist, implementation or customer success for lab software such as ELN and LIMS, scientific account management, technical sales of scientific instruments or software), a product role (product manager, product owner or product specialist) at a science software, informatics, instrument or drug discovery company, a data or computational role for chemistry or drug discovery (cheminformatics, computational chemistry, data science, R&D informatics, applied AI for chemistry), or a role away from the bench that values a science doctorate, such as science or medical communication and writing, editing, science policy, scientific or life sciences consulting, business development, technology transfer, patent or IP analysis, market or competitive intelligence, product or program roles at a science company, or technical sales for scientific products?",
    {
      true: "The day-to-day work is chemistry or a closely related science, or scientific data, support, consulting, communication, writing, strategy or business work where the posting wants or clearly benefits from a science doctorate",
      false: "AI training work of any kind: writing, grading, rating or reviewing questions, answers or model outputs to train or evaluate an AI or language model, data annotation or labeling, expert contributor or domain expert panels for AI companies, and any contract or freelance gig of that sort. Also: software engineering, general sales or marketing with no scientific content, manufacturing operations, clinical operations, quality or regulatory paperwork only, general finance or administration, a student internship, or anything that needs credentials the candidate lacks (a law degree, an MBA only, a nursing or medical license). Also false for work of a kind the candidate lists under does_not_want_work_in, whatever else fits",
    },
  ),
  is_academic_post: noul(
    "Is this a postdoctoral, fellowship or research post at a university, college, hospital or non-profit research institute, as opposed to a post at a company such as a pharmaceutical or biotech maker?",
    {
      true: "The employer is a university, college, hospital, government laboratory or non-profit institute",
      false: "The employer is a company, including a pharmaceutical, biotech, chemical or instrument maker, even when the post is a postdoc there",
    },
  ),
  level: choice("What level is this posting?", {
    internship: "Internship, co-op or student post",
    new_grad: "Scientist I or II, associate scientist, research associate, a postdoc at a company, entry level, or up to 4 years of experience beyond a doctorate",
    experienced: "Requires 5 or more years of industry experience, or is senior staff, principal, lead, manager or director",
    other: "Unclear or not a job posting",
  }),
  is_unpaid: noul("Does the posting say the role is unpaid, volunteer, or for academic credit only?"),
  requires_regulated_experience: noul("Does the posting require (not merely prefer) hands-on GMP, GLP or other regulated laboratory experience, or method validation under ICH or USP rules?"),
  work_auth: choice("What does the posting require for work authorization?", {
    canada_ok: "The role is outside the United States, or no restriction is stated",
    us_sponsors: "The role is in the United States and the posting says sponsorship is available or possible",
    us_no_sponsorship: "The role is in the United States and the posting says no sponsorship, or must be authorized without sponsorship",
    us_citizenship_required: "US citizenship, a security clearance, or ITAR eligibility is required",
    remote_global: "Remote and open to candidates in any country",
    unclear: "Not stated and not inferable",
  }),
  resume_kind: choice("Which kind of resume suits this job?", {
    analytical: "Analytical chemistry: HPLC, LC-MS, GC, NMR or mass spectrometry method development, impurity profiling, characterization, quality control or analytical development",
    synthetic: "Synthetic, medicinal, process or organic chemistry, discovery chemistry or SMDD: making compounds, route design, scale-up, purification",
    nonbench: "Work away from the bench: solution consulting, applications or technical support, scientific data curation, technical writing, project design, customer-facing roles, or data science and machine learning for chemistry",
  }),
  stack_match: score("How well do the candidate's laboratory techniques, instruments, computational skills and domain knowledge match what the posting asks for?", LEVELS5),
  experience_match: score("How well does the candidate's training, experience level and background match what the posting asks for?", LEVELS5),
  location_tier: choice("Where is the role?", {
    vancouver: "Vancouver or the Lower Mainland, BC",
    canada: "Elsewhere in Canada",
    remote: "Remote, and not restricted to the United States",
    us: "In the United States, or remote restricted to the United States",
    international: "Outside Canada and the United States",
    unclear: "Not stated",
  }),
  callback_likelihood: score("Given everything, how likely is this candidate to be invited to interview if they apply?", [
    "Very unlikely", "Unlikely", "Possible", "Likely", "Very likely",
  ]),
  needs_account: noul("Does applying require creating an account or logging in on the company's own careers portal (as opposed to a single form)?"),
  requires_references: noul("Does the posting say references are required with the application?"),
};

export type FitResult = {
  score: number;
  decision: "apply" | "below_threshold" | "skip";
  skipReason: string | null;
  reasons: string[];
  components: Record<string, number>;
  locationTier: LocationTier;
  answers: Record<string, Answer>;
};

export function buildFitState(job: Job, profile: Profile, now = new Date()): Record<string, unknown> {
  const age = ageDays(job, now);
  return {
    job: {
      company: job.company,
      title: job.title,
      locations: job.locations,
      posted_days_ago: age,
      terms_from_source: job.terms,
      sponsorship_flag_from_source: job.sponsorship,
      description: job.description || "(no description available; judge from the title and company)",
    },
    candidate: {
      summary: profile.summary,
      skills: profile.skills,
      facts: profile.facts,
      graduation: profile.education[0] ? `${monthName(profile.education[0].gradMonth)} ${profile.education[0].gradYear}` : "not given",
      citizenship: profile.workAuthorization.citizenships,
      authorized_to_work_in: profile.workAuthorization.authorizedCountries,
      // Only when the profile lists any, so the ratings cached for every other profile stay valid.
      ...(sponsorshipLater(profile).length ? { authorized_now_but_needs_sponsorship_later_in: sponsorshipLater(profile) } : {}),
      preferred_locations: profile.preferences.preferredLocations,
      // Only when the profile lists any, so the ratings cached for every other profile stay valid.
      ...(profile.preferences.avoidRoles?.length ? { does_not_want_work_in: profile.preferences.avoidRoles } : {}),
    },
  };
}

/**
 * What a rating depends on: the posting as JEV sees it, the candidate, and the questions. The
 * posting's age is left out. It changes every day, it is not what the questions are about, and
 * the score takes it from the date, not from JEV.
 */
export function ratingKey(job: Job, profile: Profile): string {
  const state = buildFitState(job, profile, new Date(0)) as { job: Record<string, unknown>; candidate: unknown };
  const { posted_days_ago: _age, ...posting } = state.job;
  return hashOf({ id: job.id, posting, candidate: state.candidate, questions: fitQuestions(profile) });
}

/** Rates a posting. With a cache, an unchanged posting gets the answers JEV gave before, and the score is worked out afresh for today. */
export async function rateJob(jev: JevClient, job: Job, profile: Profile, now = new Date(), cache?: KeyedCache<Record<string, Answer>>): Promise<FitResult> {
  const key = cache ? ratingKey(job, profile) : "";
  let answers = cache?.get(key);
  if (!answers) {
    answers = await jev.decide(buildFitState(job, profile, now), fitQuestions(profile), `rate:${job.company}:${job.title}`);
    cache?.set(key, answers);
  }
  return scoreFromAnswers(job, answers, now, usStatus(profile), focusOf(profile), abroadOf(profile));
}

export function scoreFromAnswers(
  job: Job,
  answers: Record<string, Answer>,
  now = new Date(),
  us: { authorized: boolean; citizen: boolean } = { authorized: false, citizen: false },
  focus: "software" | "science" = "software",
  abroad?: Abroad,
): FitResult {
  const science = focus === "science";
  // A rating saved before a question existed simply lacks it; that reads as "no".
  const n = (k: string) => (answers[k] as NoulAnswer | undefined)?.noul ?? 0;
  const c = (k: string) => answers[k] as ChoiceAnswer;
  const s = (k: string) => answers[k] as ScoreAnswer;
  const reasons: string[] = [];

  const codeTier = locationTier(job.locations);
  const tier: LocationTier = codeTier !== "unclear" ? codeTier : (c("location_tier").choice as LocationTier);

  let skipReason: string | null = null;
  if (science ? n("is_target_role") < 0.5 : n("is_software_role") < 0.5) skipReason = science ? "not a chemistry or science role" : "not a software role";
  else if (science && n("is_academic_post") > 0.6) skipReason = "academic postdoc or fellowship";
  else if (c("level").choice === "experienced" && c("level").confidence >= 0.6) skipReason = "requires professional experience";
  else if (n("is_unpaid") > 0.7) skipReason = "unpaid";
  else if (n("needs_advanced_degree") > 0.7) skipReason = "advanced degree required";
  else if (c("work_auth").choice === "us_no_sponsorship" && c("work_auth").confidence >= 0.5 && !us.authorized) skipReason = "US role, no sponsorship";
  else if (c("work_auth").choice === "us_citizenship_required" && c("work_auth").confidence >= 0.5 && !us.citizen) skipReason = "US citizenship or clearance required";
  else if (job.ats === "other" && n("needs_account") > 0.9) skipReason = "needs an account to apply";
  else if (n("requires_references") > 0.85) skipReason = "references required";

  const levelFit = { internship: science ? 0.2 : 1, new_grad: 1, experienced: 0.1, other: 0.3 }[c("level").choice] ?? 0.3;
  const termFit = science ? 1 : ({ summer: 1, new_grad: 1, winter: 0.8, earlier: 0.3, other: 0.5 }[c("term").choice] ?? 0.5);
  const components = {
    stackMatch: scoreToUnit(s("stack_match").score, LEVELS5.length),
    experienceMatch: scoreToUnit(s("experience_match").score, LEVELS5.length),
    callbackLikelihood: scoreToUnit(s("callback_likelihood").score, 5),
    levelFit,
    termFit,
    interviewPractical: n("interview_practical"),
  };
  let base = 0;
  for (const [k, w] of Object.entries(science ? SCIENCE_FIT_WEIGHTS : FIT_WEIGHTS)) base += w * (components[k as keyof typeof components] ?? 0);
  const age = ageDays(job, now);
  const recency = age === null ? 0.85 : 1 - (1 - RECENCY_FLOOR) * Math.min(1, age / (science ? DISCOVER.scienceMaxAgeDays : DISCOVER.maxAgeDays));
  // The candidate may still apply, so a graduation window that excludes them lowers the rank instead of dropping the job.
  const gradExcluded = n("graduation_excluded") > 0.7;
  // The same holds for a regulated-lab requirement the candidate cannot meet: they may still apply, and any such question on the form is left for them.
  const needsRegulated = n("requires_regulated_experience") > 0.7;
  const accepted = acceptedAbroad(job, tier, abroad);
  const locationMultiplier = accepted ? ABROAD_LOCATION_MULTIPLIER : (science ? SCIENCE_LOCATION_MULTIPLIER : LOCATION_MULTIPLIER)[tier];
  const scoreValue =
    Math.round(
      base * locationMultiplier * recency * (gradExcluded ? GRADUATION_MISMATCH_MULTIPLIER : 1) * (needsRegulated ? REGULATED_EXPERIENCE_MULTIPLIER : 1) * 1000,
    ) / 1000;

  if (c("work_auth").choice === "us_sponsors" && !us.authorized) reasons.push("US role, sponsorship offered");
  if (c("work_auth").choice === "unclear" && tier === "us" && !us.authorized) reasons.push("US role, sponsorship not stated");
  if (gradExcluded) reasons.push("asks for a different graduation date");
  if (needsRegulated) reasons.push("asks for GMP or regulated-lab experience the profile does not state");
  if (n("returning_student_required") > 0.6) reasons.push("may require returning to school after the term");
  if (n("interview_practical") > 0.6) reasons.push("practical interview process");
  reasons.push(`stack ${LEVELS5[Math.round(s("stack_match").score)] ?? ""}`.toLowerCase());
  reasons.push(`callback ${s("callback_likelihood").legend[String(Math.round(s("callback_likelihood").score))] ?? ""}`.toLowerCase());

  if (accepted) reasons.push(`abroad: queued only at fit ${abroad!.minFit} or higher`);
  const threshold = accepted ? Math.max(DISCOVER.applyThreshold, abroad!.minFit) : DISCOVER.applyThreshold;
  const decision: FitResult["decision"] = skipReason ? "skip" : scoreValue >= threshold ? "apply" : "below_threshold";
  return { score: scoreValue, decision, skipReason, reasons, components, locationTier: tier, answers };
}
