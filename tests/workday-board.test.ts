import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchWorkdayBoard, gateFor, postedDate, resetWorkdayGate, workdayParts, workdaySearchJob, workdayRefused, type WorkdayBoard } from "../src/sources/ats/workday.js";

const board: WorkdayBoard = { tenant: "acme", dc: 5, site: "Careers", company: "Acme Pharma" };
const now = new Date("2026-11-16T12:00:00Z");
const real = globalThis.fetch;

type Posting = { title: string; externalPath: string; locationsText: string; postedOn: string };
const posting = (n: number, over: Partial<Posting> = {}): Posting => ({ title: `Scientist ${n}`, externalPath: `/job/San-Diego/Scientist-${n}_R${n}`, locationsText: "San Diego, CA", postedOn: "Posted 3 Days Ago", ...over });

/** Replaces the network. Each call is recorded; `reply` decides what Workday says. */
function stub(reply: (call: { url: string; body: { searchText: string; offset: number; limit: number } }) => { status: number; json?: unknown; headers?: Record<string, string> }) {
  const calls: { url: string; body: { searchText: string; offset: number; limit: number }; at: number }[] = [];
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}");
    calls.push({ url: String(input), body, at: Date.now() });
    const r = reply({ url: String(input), body });
    return new Response(r.json === undefined ? "" : JSON.stringify(r.json), { status: r.status, headers: r.headers ?? {} });
  }) as typeof fetch;
  return calls;
}

beforeEach(() => resetWorkdayGate());
afterEach(() => {
  globalThis.fetch = real;
});

describe("postedDate", () => {
  it.each([
    ["Posted Today", "2026-11-16"],
    ["Posted Yesterday", "2026-11-15"],
    ["Posted 5 Days Ago", "2026-11-11"],
    ["Posted 30+ Days Ago", "2026-10-17"],
    ["", null],
    ["Open until filled", null],
  ])("%s", (text, date) => expect(postedDate(text, now)).toBe(date));
});

describe("a search result as a job", () => {
  it("is a link the apply step can read, with the employer's name and an honest location", () => {
    const j = workdaySearchJob(posting(7), board, now);
    expect(j.url).toBe("https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/San-Diego/Scientist-7_R7");
    expect(workdayParts(j.url)).toMatchObject({ tenant: "acme", site: "Careers" });
    expect(j).toMatchObject({ company: "Acme Pharma", ats: "workday", title: "Scientist 7", locations: ["San Diego, CA"], postedAt: "2026-11-13", description: "" });
    expect(workdaySearchJob(posting(8, { locationsText: "3 Locations" }), board, now).locations).toEqual([]);
  });
});

describe("reading an employer's careers page", () => {
  it("asks for each term, pages through, and counts a posting once", async () => {
    const calls = stub(({ body }) => {
      const all = body.searchText === "chemist" ? [1, 2, 3] : [3, 4];
      return { status: 200, json: { total: all.length, jobPostings: all.map((n) => posting(n)) } };
    });
    const { jobs, refused } = await fetchWorkdayBoard(board, { terms: ["chemist", "scientist"], now, cacheMs: 0, gapMs: 0 });
    expect(calls.map((c) => c.body.searchText)).toEqual(["chemist", "scientist"]);
    expect(calls[0]?.url).toBe("https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/Careers/jobs");
    expect(jobs.map((j) => j.title).sort()).toEqual(["Scientist 1", "Scientist 2", "Scientist 3", "Scientist 4"]);
    expect(refused).toBeNull();
  });

  it("goes to the next page only while there are more postings", async () => {
    const calls = stub(({ body }) => ({ status: 200, json: { total: 25, jobPostings: Array.from({ length: Math.min(20, 25 - body.offset) }, (_, i) => posting(body.offset + i)) } }));
    const { jobs } = await fetchWorkdayBoard(board, { terms: ["scientist"], now, cacheMs: 0, gapMs: 0 });
    expect(calls.map((c) => c.body.offset)).toEqual([0, 20]);
    expect(jobs).toHaveLength(25);
  });

  it("stops at the first refusal, keeps what it read, and leaves that employer alone after", async () => {
    let n = 0;
    const calls = stub(() => (++n === 1 ? { status: 200, json: { total: 1, jobPostings: [posting(1)] } } : { status: 429 }));
    const { jobs, refused } = await fetchWorkdayBoard(board, { terms: ["a", "b", "c", "d"], now, cacheMs: 0, gapMs: 0 });
    expect(jobs.map((j) => j.title)).toEqual(["Scientist 1"]);
    expect(refused).toBe("asked for fewer requests (429)");
    expect(calls).toHaveLength(2);
    expect(workdayRefused("https://acme.wd5.myworkdayjobs.com")).toBe(true);
    // A later search of the same employer makes no request at all, and still says why it read nothing.
    const later = await fetchWorkdayBoard(board, { terms: ["e"], now, cacheMs: 0, gapMs: 0 });
    expect(calls).toHaveLength(2);
    expect(later).toEqual({ jobs: [], refused: "asked for fewer requests (429)" });
  });

  it("says so when the employer puts a robot check in front of its search, and does not try again", async () => {
    const calls = stub(() => ({ status: 429, headers: { "cf-mitigated": "challenge", "content-type": "text/html" } }));
    const read = await fetchWorkdayBoard(board, { terms: ["chemist", "scientist"], now, cacheMs: 0, gapMs: 0 });
    expect(read).toEqual({ jobs: [], refused: "put up a robot check for the tool" });
    expect(calls).toHaveLength(1);
    const later = await fetchWorkdayBoard(board, { terms: ["e"], now, cacheMs: 0, gapMs: 0 });
    expect(later.refused).toBe("put up a robot check for the tool");
    expect(calls).toHaveLength(1);
  });
});

describe("the request gate", () => {
  it("runs one request at a time, a gap apart, in the order asked", async () => {
    const gate = gateFor("https://acme.wd5.myworkdayjobs.com", 60);
    const times: number[] = [];
    await Promise.all([1, 2, 3].map((i) => gate(async () => { times.push(Date.now()); return i; })));
    expect(times).toHaveLength(3);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(50);
    expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(50);
  });
  it("does not make one employer wait for another", async () => {
    const a = gateFor("https://a.wd5.myworkdayjobs.com", 400);
    const b = gateFor("https://b.wd5.myworkdayjobs.com", 400);
    await a(async () => 1);
    const start = Date.now();
    await b(async () => 2);
    expect(Date.now() - start).toBeLessThan(200);
  });
});
