import { beforeEach, describe, expect, it, vi } from "vitest";

// Everything a search would fetch is stubbed, so this test needs no network and ignores the on-disk cache.
const calls = vi.hoisted(() => ({ lists: [] as string[], boards: [] as string[], hand: [] as string[], failing: new Set<string>() }));

vi.mock("../src/sources/simplify.js", () => ({ fetchSimplify: async () => { calls.lists.push("simplify"); return []; } }));
vi.mock("../src/sources/githubReadme.js", () => ({ fetchReadmeSources: async () => { calls.lists.push("readme"); return []; } }));
vi.mock("../src/sources/jobswithpay.js", () => ({ fetchJobsWithPay: async () => { calls.lists.push("jobswithpay"); return []; } }));
vi.mock("../src/sources/ats/greenhouse.js", async (orig) => ({ ...(await orig<object>()), fetchGreenhouseBoard: async (slug: string) => { calls.boards.push(`greenhouse:${slug}`); if (calls.failing.has(`greenhouse:${slug}`)) throw new Error("timed out"); return []; } }));
vi.mock("../src/sources/ats/lever.js", async (orig) => ({ ...(await orig<object>()), fetchLeverBoard: async (slug: string) => { calls.boards.push(`lever:${slug}`); return []; } }));
vi.mock("../src/sources/ats/ashby.js", async (orig) => ({ ...(await orig<object>()), fetchAshbyBoard: async (slug: string) => { calls.boards.push(`ashby:${slug}`); return []; } }));
vi.mock("../src/sources/ats/smartrecruiters.js", async (orig) => ({ ...(await orig<object>()), fetchSmartRecruitersBoard: async (b: { company: string }) => { calls.hand.push(`smartrecruiters:${b.company}`); return []; } }));
vi.mock("../src/sources/ats/workday.js", async (orig) => ({ ...(await orig<object>()), fetchWorkdayBoard: async (b: { tenant: string }) => { calls.hand.push(`workday:${b.tenant}`); return { jobs: [], refused: null }; } }));

const { collectJobs } = await import("../src/discover.js");
const { SCIENCE_BOARDS, SEED_BOARDS, SCIENCE_SMARTRECRUITERS_BOARDS, SCIENCE_WORKDAY_BOARDS } = await import("../src/sources/companies.js");

beforeEach(() => {
  calls.lists.length = 0;
  calls.boards.length = 0;
  calls.hand.length = 0;
  calls.failing.clear();
});

describe("where a search looks", () => {
  it("a science search reads no software list, and polls exactly the science boards", async () => {
    await collectJobs({ focus: "science" });
    expect(calls.lists).toEqual([]);
    expect(calls.boards.sort()).toEqual(SCIENCE_BOARDS.map((b) => `${b.ats}:${b.slug}`).sort());
    // The by-hand track reads every listed Workday and SmartRecruiters employer too.
    expect(calls.hand.sort()).toEqual([...SCIENCE_WORKDAY_BOARDS.map((b) => `workday:${b.tenant}`), ...SCIENCE_SMARTRECRUITERS_BOARDS.map((b) => `smartrecruiters:${b.company}`)].sort());
  });
  it("a software search still reads the lists and the software boards", async () => {
    await collectJobs({});
    expect(calls.lists.sort()).toEqual(["jobswithpay", "readme", "simplify"]);
    for (const b of SEED_BOARDS) expect(calls.boards).toContain(`${b.ats}:${b.slug}`);
  });
});

describe("a search that cannot read its boards", () => {
  it("stops instead of rebuilding the queue from what it did read", async () => {
    // Every Greenhouse board times out: well over a fifth of the boards.
    for (const b of SCIENCE_BOARDS) if (b.ats === "greenhouse") calls.failing.add(`greenhouse:${b.slug}`);
    await expect(collectJobs({ focus: "science" })).rejects.toThrow(/company boards could not be read, so the queue was left as it was/);
  });
  it("carries on when only a board or two fails", async () => {
    const first = SCIENCE_BOARDS.find((b) => b.ats === "greenhouse")!;
    calls.failing.add(`greenhouse:${first.slug}`);
    await expect(collectJobs({ focus: "science" })).resolves.toEqual([]);
  });
});
