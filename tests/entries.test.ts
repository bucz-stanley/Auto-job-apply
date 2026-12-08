import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { profileEntries, yearMonth } from "../src/browser/entries.js";
import { ProfileSchema } from "../src/profile/schema.js";

const profile = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));

describe("yearMonth", () => {
  it("reads the month a profile date names, in the form the board's picker takes", () => {
    expect(yearMonth("2020-08")).toBe("2020-08");
    expect(yearMonth("2020-8-01")).toBe("2020-08");
    expect(yearMonth("08/2020")).toBe("2020-08");
    expect(yearMonth("present")).toBeNull();
  });
});

describe("profileEntries", () => {
  const entries = profileEntries(profile);

  it("gives one experience entry per job and one education entry per degree, in the profile's words", () => {
    const jobs = entries.filter((e) => e.section === "experience");
    const degrees = entries.filter((e) => e.section === "education");
    expect(degrees).toHaveLength(profile.education.length);
    expect(jobs.length).toBeLessThanOrEqual(profile.experience.length);
    const first = profile.experience[0]!;
    const e = jobs[0]!;
    expect(e.typed.find((t) => t.part === "title")?.text).toBe(first.title);
    expect(e.typed.find((t) => t.part === "company")?.text).toBe(first.company);
    expect(e.typed.find((t) => t.part === "from")?.text).toBe(yearMonth(first.start));
    expect(e.current).toBe(first.current);
    expect(e.to).toBe(first.current ? null : yearMonth(first.end));
  });

  it("types each degree's own school, field, degree and months", () => {
    const d = profile.education[0]!;
    const e = entries.find((x) => x.section === "education")!;
    const typed = Object.fromEntries(e.typed.map((t) => [t.part, t.text]));
    expect(typed).toMatchObject({ institution: d.school, major: d.field, degree: d.degree, from: `${d.startYear}-${String(d.startMonth).padStart(2, "0")}` });
    expect(e.current).toBe(d.status === "in_progress");
    expect(e.to).toBe(e.current ? null : `${d.gradYear}-${String(d.gradMonth).padStart(2, "0")}`);
  });

  it("picks the title, company and school from the board's suggestions rather than leaving free text", () => {
    for (const e of entries) for (const t of e.typed) expect(!!t.choose).toBe(["title", "company", "institution"].includes(t.part));
  });
});
