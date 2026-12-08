import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSmartRecruitersPosting, smartrecruitersFormUrl, smartrecruitersRef } from "../src/sources/ats/smartrecruiters.js";
import { deepRootsSource } from "../src/browser/cdp.js";

const UUID = "11111111-2222-4333-8444-555555555555";

describe("a SmartRecruiters link", () => {
  it("names the company and the posting, from the form's link or the public page", () => {
    expect(smartrecruitersRef(`https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/${UUID}?dcr_ci=Acme&sid=abc`)).toEqual({ company: "Acme", posting: UUID });
    expect(smartrecruitersRef("https://jobs.smartrecruiters.com/Acme/743999000012345-senior-chemist")).toEqual({ company: "Acme", posting: "743999000012345" });
    expect(smartrecruitersRef("https://boards.greenhouse.io/acme/jobs/123")).toBeNull();
    expect(smartrecruitersRef("not a link")).toBeNull();
  });
  it("opens the apply form with only the company, which is all the form needs", () => {
    expect(smartrecruitersFormUrl("Acme", UUID)).toBe(`https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/${UUID}?dcr_ci=Acme`);
  });
});

describe("reading a SmartRecruiters posting", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("makes a job from the public API, with the form's link as its address", async () => {
    const body = {
      id: "743999000012345",
      uuid: UUID,
      name: " Senior Chemist ",
      refNumber: "R1",
      releasedDate: "2026-11-05T22:56:08.000Z",
      company: { name: "Acme", identifier: "Acme" },
      location: { fullLocation: "North Chicago, IL, United States" },
      jobAd: { sections: { jobDescription: { title: "Job Description", text: "<p>Develop <b>HPLC</b> methods.</p>" }, qualifications: { title: "Qualifications", text: "<ul><li>PhD</li></ul>" } } },
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));
    const job = await fetchSmartRecruitersPosting(`https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/${UUID}?dcr_ci=Acme&sid=zzz`);
    expect(job?.title).toBe("Senior Chemist");
    expect(job?.company).toBe("Acme");
    expect(job?.ats).toBe("smartrecruiters");
    expect(job?.url).toBe(smartrecruitersFormUrl("Acme", UUID));
    expect(job?.locations).toEqual(["North Chicago, IL, United States"]);
    expect(job?.postedAt).toBe("2026-11-05");
    expect(job?.description).toContain("Develop HPLC methods.");
    expect(job?.description).toContain("PhD");
    expect(job?.description).not.toContain("<");
  });
  it("is null for a link that is not SmartRecruiters", async () => {
    expect(await fetchSmartRecruitersPosting("https://example.com/job/1")).toBeNull();
  });
});

describe("the lookup that sees inside web components", () => {
  it("carries the configured sites and no leftover placeholder", () => {
    const source = deepRootsSource();
    expect(source).toContain('"smartrecruiters.com"');
    expect(source).not.toContain("__SITES__");
  });
  it("is plain JavaScript that parses, and uses no timer", () => {
    const source = deepRootsSource();
    expect(() => new Function(source)).not.toThrow();
    expect(source).not.toMatch(/setTimeout|setInterval|requestAnimationFrame/);
  });
});
