import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DISCOVER } from "../src/config.js";
import { byHandWhy, isByHand } from "../src/discover.js";
import { locationTier, preFilter } from "../src/jobs/hardFilters.js";
import type { Job } from "../src/jobs/normalize.js";
import { entryFor, type QueueEntry } from "../src/jobs/queue.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { answerSheet, byHandCandidates, byHandIndex } from "../src/run/byhand.js";
import { fetchSmartRecruitersBoard, smartrecruitersFormUrl } from "../src/sources/ats/smartrecruiters.js";

const profile = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));

const job = (over: Partial<Job> = {}): Job => ({
  id: "j1",
  source: "test",
  company: "Acme Pharma",
  title: "Scientist I, Analytical Development",
  url: "https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Scientist_R1",
  ats: "workday",
  locations: ["Boston, MA"],
  postedAt: new Date().toISOString().slice(0, 10),
  terms: [],
  sponsorship: "unknown",
  degrees: [],
  category: null,
  ...over,
});

const entry = (over: Partial<QueueEntry> & { score?: number; decision?: "apply" | "skip" | "below_threshold" } = {}): QueueEntry =>
  ({
    job: (over.job ?? job()) as QueueEntry["job"],
    fit: { score: over.score ?? 0.5, decision: over.decision ?? "apply", skipReason: null, reasons: ["HPLC and LC-MS method work matches"], components: {}, locationTier: "us", answers: {} },
    preFilterReason: "by hand: workday needs an account",
    status: "skipped",
    statusReason: "by hand: workday needs an account",
    attempts: 0,
    discoveredAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    appliedAt: null,
    notes: null,
    waitingFor: null,
    answers: [],
    replies: [],
    response: null,
    ...over,
  }) as QueueEntry;

describe("the by-hand track", () => {
  it("takes jobs on boards the tool cannot send, and jobs turned down only for wanting an account", () => {
    expect(byHandWhy({ ats: "smartrecruiters" }, null)).toMatch(/^by hand: SmartRecruiters/);
    expect(byHandWhy({ ats: "workday" }, "workday (needs an account per company)")).toMatch(/^by hand: workday/);
    expect(byHandWhy({ ats: "other" as Job["ats"] }, "careers site needs an account")).toBe("by hand: careers site needs an account");
    expect(byHandWhy({ ats: "greenhouse" }, null)).toBeNull();
    expect(byHandWhy({ ats: "greenhouse" }, "posted 60 days ago")).toBeNull();
  });

  it("sets aside only the board's own limits: every other rule still holds", () => {
    const now = new Date();
    const fresh = job();
    expect(preFilter(fresh, now, () => false, { authorized: true, citizen: true }, 45, () => false, "science")).toMatch(/workday/);
    expect(preFilter(fresh, now, () => false, { authorized: true, citizen: true }, 45, () => false, "science", true)).toBeNull();
    const old = job({ postedAt: "2020-01-01" });
    expect(preFilter(old, now, () => false, { authorized: true, citizen: true }, 45, () => false, "science", true)).toMatch(/posted/);
    const offTopic = job({ title: "Senior Accountant" });
    expect(preFilter(offTopic, now, () => false, { authorized: true, citizen: true }, 45, () => false, "science", true)).toMatch(/not a chemistry/);
  });

  it("lists by-hand jobs worth applying to, best first, leaving out what was sent under any link", () => {
    const a = entry({ job: job({ id: "a", title: "Scientist A" }), score: 0.4 });
    const b = entry({ job: job({ id: "b", title: "Scientist B" }), score: 0.7 });
    const low = entry({ job: job({ id: "c", title: "Scientist C" }), score: 0.2, decision: "below_threshold" });
    const queued = { ...entry({ job: job({ id: "d", title: "Scientist D" }) }), status: "queued" as const, statusReason: null };
    const sentByHand = entry({ job: job({ id: "e", title: "Scientist E" }), score: 0.9 });
    expect(isByHand(a)).toBe(true);
    expect(isByHand(queued)).toBe(false);
    const got = byHandCandidates([a, b, low, queued, sentByHand], [{ company: "Acme Pharma", role: "Scientist E" }]);
    expect(got.map((e) => e.job.id)).toEqual(["b", "a"]);
  });

  it("writes an answer sheet from the profile alone, with the link, the files and the step that records the job", () => {
    const e = entry();
    const sheet = answerSheet(profile, e, { resume: "/x/resume.pdf", cover: "/x/cover.pdf", coverText: "Dear Hiring Manager,\n\nText.", recruiter: null }, ["GMP"]);
    expect(sheet).toContain(e.job.url);
    expect(sheet).toContain("resume.pdf");
    expect(sheet).toContain("cover.pdf");
    expect(sheet).toContain(profile.email);
    expect(sheet).toContain(profile.workAuthorization.statement);
    expect(sheet).toContain(`npx jev mark ${e.job.id} --status applied`);
    // What the posting wants and the profile does not hold is named as such, never as a claim.
    expect(sheet).toMatch(/does not say[\s\S]*- GMP/);
    for (const s of profile.answers) expect(sheet).toContain(s.question.replace(/\|/g, "/"));
    expect(sheet).not.toMatch(/[–—]/);
  });

  it("indexes packets best first", () => {
    const md = byHandIndex([
      { entry: entry({ job: job({ id: "lo", title: "Low" }), score: 0.31 }), dir: "/d/lo" },
      { entry: entry({ job: job({ id: "hi", title: "High" }), score: 0.62 }), dir: "/d/hi" },
    ]);
    expect(md.indexOf("High")).toBeLessThan(md.indexOf("Low"));
    expect(md).toContain("npx jev mark <id> --status applied");
  });

  it("never queues a by-hand job for a run, however well it rates", () => {
    const fit = { score: 0.9, decision: "apply" as const, skipReason: null, reasons: [], components: {}, locationTier: "us", answers: {} };
    const e = entryFor(job(), fit as never, "by hand: workday needs an account");
    expect(e.status).toBe("skipped");
    expect(isByHand(e)).toBe(true);
    // Rediscovered with a rating on file, a queued by-hand job is set aside again.
    const again = entryFor(job(), fit as never, "by hand: workday needs an account", { ...e, status: "queued", statusReason: null });
    expect(again.status).toBe("skipped");
    expect(entryFor(job(), fit as never, null).status).toBe("queued");
  });

  it("reads a country named last as the country, even after something that looks like a state", () => {
    expect(locationTier(["Westport, MO, Ireland"])).toBe("international");
    expect(locationTier(["Westport, MO, Ireland", "North Chicago, IL, United States"])).toBe("us");
    expect(locationTier(["St. Louis, MO"])).toBe("us");
  });

  it("is on by default for a science search, and its limits are bounded", () => {
    expect(DISCOVER.byHand.enabled).toBe(true);
    expect(DISCOVER.byHand.maxRatedPerRun).toBeGreaterThan(0);
    expect(DISCOVER.byHand.packetsPerRun).toBeGreaterThan(0);
  });
});

describe("reading a company's SmartRecruiters postings", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("makes jobs with the form's link, one request per term and page", async () => {
    const UUID = "11111111-2222-4333-8444-555555555555";
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        const body = { totalFound: 1, content: [{ id: "743999000012345", uuid: UUID, name: " Senior Chemist ", releasedDate: "2026-11-05T22:56:08.000Z", company: { identifier: "Acme", name: "Acme" }, location: { city: "Boston", region: "MA", country: "us" } }] };
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const jobs = await fetchSmartRecruitersBoard({ company: "Acme", name: "Acme Pharma" }, { terms: ["chemist", "scientist"], cacheMs: 0, gapMs: 0 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.url).toBe(smartrecruitersFormUrl("Acme", UUID));
    expect(jobs[0]?.company).toBe("Acme Pharma");
    expect(jobs[0]?.title).toBe("Senior Chemist");
    expect(jobs[0]?.ats).toBe("smartrecruiters");
    expect(jobs[0]?.locations).toEqual(["Boston, MA, us"]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("/v1/companies/Acme/postings?q=chemist");
  });
});
