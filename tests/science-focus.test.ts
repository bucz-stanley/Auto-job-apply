import { describe, expect, it } from "vitest";
import { DISCOVER, SCIENCE_FIT_WEIGHTS } from "../src/config.js";
import { isScienceTitle, preFilter } from "../src/jobs/hardFilters.js";
import type { Job } from "../src/jobs/normalize.js";
import { fitQuestions, focusOf, FIT_QUESTIONS, SCIENCE_QUESTIONS, scoreFromAnswers } from "../src/jobs/rate.js";
import { SCIENCE_BOARDS, SEED_BOARDS } from "../src/sources/companies.js";
import type { Answer } from "../src/jev/types.js";

const now = new Date("2026-11-15T12:00:00Z");
const us = { authorized: true, citizen: true };
const job = (over: Partial<Job> = {}): Job => ({
  id: "s", source: "t", company: "Acme Bio", title: "Scientist II, Analytical Development", url: "https://job-boards.greenhouse.io/acme/jobs/1", ats: "greenhouse",
  locations: ["San Diego, CA"], postedAt: "2026-11-05", terms: [], sponsorship: "unknown", degrees: ["PhD"], category: null, ...over,
});

describe("isScienceTitle", () => {
  it.each([
    "Scientist II, Analytical Development",
    "Senior Scientist, Medicinal Chemistry",
    "Research Associate, Peptide Chemistry",
    "Computational Chemist",
    "Application Scientist, LC-MS",
    "Solutions Consultant, Scientific Data",
    "Chemistry Expert, AI Evaluation",
    "QC Chemist II",
    "Quality Control Scientist",
    "Contract Scientific Technical Writer",
    "Research Associate - Data Curation",
    "Postdoctoral Fellow, Process Development",
  ])("keeps %s", (t) => expect(isScienceTitle(t)).toBe(true));
  it.each([
    "Software Engineer",
    "Account Executive",
    "Summer Intern, Chemistry",
    "Director, Analytical Development",
    "VP of Chemistry",
    "Principal Scientist",
    "Recruiter",
  ])("drops %s", (t) => expect(isScienceTitle(t)).toBe(false));
});

describe("preFilter with a science focus", () => {
  it("keeps a science role that asks for a PhD, which a software search would turn down", () => {
    expect(preFilter(job(), now, () => false, us, DISCOVER.scienceMaxAgeDays, () => false, "science")).toBeNull();
    expect(preFilter(job({ title: "Software Engineer I" }), now, () => false, us, undefined, () => false, "software")).toMatch(/advanced degree/);
  });
  it("drops a title that is not a science role", () => {
    expect(preFilter(job({ title: "Sales Development Representative" }), now, () => false, us, 45, () => false, "science")).toMatch(/not a chemistry or science role/);
  });
  it("looks back further for a science search", () => {
    const old = job({ postedAt: "2026-10-10" });
    expect(preFilter(old, now, () => false, us, undefined, () => false, "science")).toMatch(/days ago/);
    expect(preFilter(old, now, () => false, us, DISCOVER.scienceMaxAgeDays, () => false, "science")).toBeNull();
  });
  it("still refuses account-only boards", () => {
    expect(preFilter(job({ ats: "workday" }), now, () => false, us, 45, () => false, "science")).toMatch(/workday/);
  });
});

function answers(over: Record<string, Partial<Answer>> = {}): Record<string, Answer> {
  const base: Record<string, Answer> = {
    is_target_role: { type: "noul", noul: 0.97 },
    is_academic_post: { type: "noul", noul: 0.02 },
    level: { type: "choice", choice: "new_grad", probabilities: { new_grad: 1 }, confidence: 1 },
    is_unpaid: { type: "noul", noul: 0.02 },
    requires_regulated_experience: { type: "noul", noul: 0.05 },
    work_auth: { type: "choice", choice: "us_sponsors", probabilities: { us_sponsors: 1 }, confidence: 1 },
    stack_match: { type: "score", score: 3, legend: {}, probabilities: {}, confidence: 0.8 },
    experience_match: { type: "score", score: 3, legend: {}, probabilities: {}, confidence: 0.8 },
    location_tier: { type: "choice", choice: "us", probabilities: {}, confidence: 1 },
    callback_likelihood: { type: "score", score: 3, legend: { "3": "Likely" }, probabilities: {}, confidence: 0.7 },
    needs_account: { type: "noul", noul: 0.1 },
    requires_references: { type: "noul", noul: 0.05 },
  };
  for (const [k, v] of Object.entries(over)) base[k] = { ...(base[k] as Answer), ...v } as Answer;
  return base;
}

describe("scoring with a science focus", () => {
  it("weights sum to one", () => {
    expect(Object.values(SCIENCE_FIT_WEIGHTS).reduce<number>((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });
  it("asks every question the scorer reads", () => {
    for (const k of Object.keys(answers())) expect(SCIENCE_QUESTIONS).toHaveProperty(k);
  });
  it("queues a good fresh US science role, with no term or graduation question", () => {
    const fit = scoreFromAnswers(job(), answers(), now, us, "science");
    expect(fit.decision).toBe("apply");
    expect(fit.score).toBeGreaterThan(DISCOVER.applyThreshold);
    expect(SCIENCE_QUESTIONS).not.toHaveProperty("term");
    expect(SCIENCE_QUESTIONS).not.toHaveProperty("needs_advanced_degree");
  });
  it("skips a role that is not science, a senior role, and a role that is unpaid", () => {
    expect(scoreFromAnswers(job(), answers({ is_target_role: { noul: 0.2 } }), now, us, "science").skipReason).toBe("not a chemistry or science role");
    expect(scoreFromAnswers(job(), answers({ level: { choice: "experienced", confidence: 0.9 } }), now, us, "science").skipReason).toMatch(/experience/);
    expect(scoreFromAnswers(job(), answers({ is_unpaid: { noul: 0.9 } }), now, us, "science").skipReason).toBe("unpaid");
  });
  it("skips a postdoc at a university or institute but keeps one at a drug maker", () => {
    const postdoc = job({ title: "Postdoctoral Fellow, Process Chemistry" });
    expect(scoreFromAnswers(postdoc, answers({ is_academic_post: { noul: 0.95 } }), now, us, "science").skipReason).toBe("academic postdoc or fellowship");
    const industry = scoreFromAnswers(postdoc, answers({ is_academic_post: { noul: 0.05 } }), now, us, "science");
    expect(industry.skipReason).toBeNull();
    expect(industry.decision).toBe("apply");
  });
  it("ranks a role that wants GMP experience lower and says why, without dropping it", () => {
    const plain = scoreFromAnswers(job(), answers(), now, us, "science");
    const gmp = scoreFromAnswers(job(), answers({ requires_regulated_experience: { noul: 0.9 } }), now, us, "science");
    expect(gmp.skipReason).toBeNull();
    expect(gmp.score).toBeLessThan(plain.score);
    expect(gmp.reasons.join(" ")).toMatch(/GMP/);
  });
  it("ranks the United States above other countries", () => {
    const inUs = scoreFromAnswers(job(), answers(), now, us, "science").score;
    const abroad = scoreFromAnswers(job({ locations: ["London, UK"] }), answers(), now, us, "science").score;
    expect(inUs).toBeGreaterThan(abroad);
  });
  it("scores an accepted region abroad on its fit and queues it only at the profile's bar", () => {
    const europe = { regions: ["europe" as const], minFit: 0.75 };
    const inUs = scoreFromAnswers(job(), answers(), now, us, "science");
    const london = scoreFromAnswers(job({ locations: ["London, UK"] }), answers(), now, us, "science", europe);
    expect(london.score).toBe(inUs.score);
    expect(london.reasons.join(" ")).toMatch(/0\.75/);
    expect(london.decision).toBe(london.score >= 0.75 ? "apply" : "below_threshold");
    const low = scoreFromAnswers(job({ locations: ["Paris, France"] }), answers(), now, us, "science", { regions: ["europe"], minFit: 0.99 });
    expect(low.decision).toBe("below_threshold");
    const tokyo = scoreFromAnswers(job({ locations: ["Tokyo, Japan"] }), answers(), now, us, "science", europe);
    expect(tokyo.score).toBeLessThan(inUs.score);
  });
  it("leaves the software scoring alone by default", () => {
    expect(Object.keys(FIT_QUESTIONS)).toContain("is_software_role");
  });
});

describe("the focus a profile asks for", () => {
  const edu = [{ gradMonth: 6, gradYear: 2025 }] as never;
  it("defaults to software and reads science from the profile", () => {
    expect(focusOf({})).toBe("software");
    expect(focusOf({ preferences: {} })).toBe("software");
    expect(focusOf({ preferences: { searchFocus: "science" } })).toBe("science");
    expect(fitQuestions({ education: edu, preferences: { searchFocus: "science" } })).toBe(SCIENCE_QUESTIONS);
    expect(fitQuestions({ education: edu })).toHaveProperty("is_software_role");
  });
});

describe("science boards", () => {
  it("lists each board once, and none of the software seed boards that are not laboratories", () => {
    const keys = SCIENCE_BOARDS.map((b) => `${b.ats}:${b.slug.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    // A few biotech boards (AbCellera, Aspect Biosystems) are on both lists on purpose.
    const software = new Set(SEED_BOARDS.map((b) => `${b.ats}:${b.slug.toLowerCase()}`));
    expect(keys.filter((k) => software.has(k)).sort()).toEqual(["greenhouse:abcellera", "greenhouse:aspectbiosystems"]);
  });
});
