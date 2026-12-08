import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../src/jobs/normalize.js";

const qfile = path.join(mkdtempSync(path.join(tmpdir(), "jev-byhand-link-")), "queue.json");
const reads: string[] = [];
let board: (url: string) => Promise<Job | null> = async () => null;

vi.mock("../src/jobs/queue.js", async (orig) => {
  const real = await orig<typeof import("../src/jobs/queue.js")>();
  return { ...real, loadQueue: () => real.loadQueue(qfile), mutateQueue: <T>(fn: (q: import("../src/jobs/queue.js").QueueFile) => T) => real.mutateQueue(fn, qfile) };
});
vi.mock("../src/jobs/rate.js", () => ({
  rateJob: async () => ({ score: 0.09, decision: "skip", skipReason: "stack weak", reasons: ["stack weak"], components: {}, locationTier: "us", answers: {} }),
}));
vi.mock("../src/jobs/addJob.js", () => ({
  fetchPosting: async (url: string) => {
    reads.push(url);
    return board(url);
  },
}));

const { addByHandLink, byHandCandidates, jobFromText, LinkUnreadable, SENT_AS_LINK, slugWords } = await import("../src/run/byhand.js");
const { entryFor, loadQueue, mutateQueue } = await import("../src/jobs/queue.js");
const { HttpError } = await import("../src/util/http.js");
const { ProfileSchema } = await import("../src/profile/schema.js");

const profile = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
const jev = {} as never;
const LINK = "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/USA---North-Carolina---Wilson/Associate-Specialist--Quality-Control_R428531-1?q=analytical";
const posting = "Associate Specialist, Quality Control. ".repeat(20);

beforeEach(() => {
  reads.length = 0;
  board = async () => null;
  mutateQueue((q) => {
    q.entries = [];
  });
});

describe("words from a Workday link", () => {
  it.each([
    ["USA---North-Carolina---Wilson", "USA - North Carolina - Wilson"],
    ["Associate-Specialist--Quality-Control_R428531-1", "Associate Specialist, Quality Control"],
    ["Senior-Scientist--Combination-Product-Characterization--Onsite-_R428287-1", "Senior Scientist, Combination Product Characterization, Onsite"],
    ["Scientist-I_JR-0012345", "Scientist I"],
  ])("%s", (slug, words) => expect(slugWords(slug)).toBe(words));
});

describe("a posting the person copied off the page", () => {
  it("takes the employer they name, and the role and place from the link", () => {
    const j = jobFromText(LINK, { text: posting, company: "Acme Pharma" });
    expect(j).toMatchObject({ company: "Acme Pharma", title: "Associate Specialist, Quality Control", locations: ["USA - North Carolina - Wilson"], ats: "workday", descriptionSource: "pasted", postedAt: null });
    expect(j.description).toBe(posting.trim());
    expect(jobFromText(LINK, { text: posting, company: "Acme Pharma", title: "QC Associate", location: "Wilson, NC" })).toMatchObject({ title: "QC Associate", locations: ["Wilson, NC"] });
  });

  it("refuses a text too short to be the posting, and a link that does not name the role", () => {
    expect(() => jobFromText(LINK, { text: "Apply now", company: "Acme Pharma" })).toThrow(/too short/);
    expect(() => jobFromText("https://careers.example.com/jobs?id=7", { text: posting, company: "Acme Pharma" })).toThrow(/--title/);
    expect(() => jobFromText(LINK, { text: posting, company: "  " })).toThrow(/--company/);
  });
});

describe("a job the person sent as a link", () => {
  it("is read from its board, rated, kept on the by-hand track and given a packet whatever its rating", async () => {
    board = async () => jobFromText(LINK, { text: posting, company: "Acme Pharma" });
    const e = await addByHandLink(jev, profile, LINK);
    expect(reads).toEqual([LINK]);
    expect(e).toMatchObject({ status: "skipped", statusReason: SENT_AS_LINK, preFilterReason: null });
    expect(e.fit?.decision).toBe("skip");
    expect(byHandCandidates(loadQueue().entries).map((x) => x.job.id)).toEqual([e.job.id]);
  });

  it("stays on the by-hand track when a later search finds it again, and is never queued for a run", async () => {
    board = async () => jobFromText(LINK, { text: posting, company: "Acme Pharma" });
    const e = await addByHandLink(jev, profile, LINK);
    const apply = { score: 0.9, decision: "apply" as const, skipReason: null, reasons: [], components: {}, locationTier: "us", answers: {} };
    expect(entryFor(e.job as Job, apply as never, null, e)).toMatchObject({ status: "skipped", statusReason: SENT_AS_LINK });
  });

  it("names a robot check, never works around it, and says how to give the posting instead", async () => {
    board = async () => {
      throw new HttpError("refused", 429, LINK, true);
    };
    const err = await addByHandLink(jev, profile, LINK).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(LinkUnreadable);
    expect(String(err)).toMatch(/robot check/);
    expect(String(err)).toMatch(/--text <file> --company/);
    expect(reads).toHaveLength(1);
    expect(loadQueue().entries).toHaveLength(0);
  });

  it("with the person's copy of the page, reads nothing from the site", async () => {
    const e = await addByHandLink(jev, profile, LINK, { text: posting, company: "Acme Pharma" });
    expect(reads).toHaveLength(0);
    expect(e.job.descriptionSource).toBe("pasted");
  });

  it("refuses a job that was sent, or may have been, and one a run is in the middle of", async () => {
    const e = await addByHandLink(jev, profile, LINK, { text: posting, company: "Acme Pharma" });
    for (const status of ["applied", "submission_unknown", "awaiting_user_action"] as const) {
      mutateQueue((q) => {
        q.entries[0]!.status = status;
      });
      await expect(addByHandLink(jev, profile, LINK, { text: posting, company: "Acme Pharma" })).rejects.toThrow(status === "awaiting_user_action" ? /middle of a run/ : /sent already/);
      expect(loadQueue().entries[0]?.status).toBe(status);
    }
    expect(loadQueue().entries[0]?.job.id).toBe(e.job.id);
  });
});
