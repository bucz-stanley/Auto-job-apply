/**
 * Workday's Work Experience and Education entries, added in a real Chrome to a scripted copy of the
 * "My Experience" page (tests/helpers/workdayExperiencePage.ts). Skipped where Chrome is not installed.
 * The profile is the example one, with a made-up current job and a made-up second degree added.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Page, sleep, type Target } from "../src/browser/cdp.js";
import { applyFills } from "../src/browser/fill.js";
import { dump, install, statesNow } from "../src/browser/session.js";
import { addWorkdayEntries, degreeChooser, workdayBlocks, type ChooseDegree } from "../src/browser/workdayEntries.js";
import { BROWSER, childEnv } from "../src/config.js";
import type { JevClient } from "../src/jev/client.js";
import type { Job } from "../src/jobs/normalize.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { DEGREES, experiencePage } from "./helpers/workdayExperiencePage.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
const profile = ProfileSchema.parse({
  ...example,
  experience: [
    { company: "Sample Labs", title: "Research Chemist", location: "Edmonton, AB", start: "2026-09", end: "present", current: true, bullets: ["Ran sample assays.", "Kept the lab notebook."] },
    ...example.experience,
  ],
  education: [...example.education, { school: "Example Institute", degree: "Doctor of Philosophy", field: "Chemical Biology", startMonth: 9, startYear: 2027, gradMonth: 6, gradYear: 2031, status: "in_progress" }],
});
const job = { id: "test", company: "Acme", title: "Chemist", ats: "workday", url: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/X_R1" } as unknown as Job;

// Stands in for JEV: the option whose words name the same kind of degree.
const choose: ChooseDegree = async (block, options) => {
  const kind = /doctor|ph\.?d/i.test(block.degree ?? "") ? /doctorate/i : /bachelor/i.test(block.degree ?? "") ? /bachelor/i : null;
  return (kind && options.find((o) => kind.test(o))) ?? null;
};

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

/** What the page holds, block by block, read straight from its boxes. */
const PAGE_STATE = `JSON.stringify([...document.querySelectorAll("[role=group][aria-labelledby$='-head'] h4")].map((h) => {
  const g = h.closest("[role=group]");
  const v = (name) => { const b = g.querySelector('[data-automation-id="formField-' + name + '"]'); if (!b || b.style.display === "none") return null; const c = b.querySelector("input:not([type=checkbox]), textarea, button"); return c ? (c.tagName === "BUTTON" ? c.textContent : c.value) : null; };
  const date = (name) => { const b = g.querySelector('[data-automation-id="formField-' + name + '"]'); if (!b || b.style.display === "none") return null; return [...b.querySelectorAll("input")].map((i) => i.value).join("/"); };
  const current = g.querySelector('[data-automation-id="formField-currentlyWorkHere"] input');
  return { name: h.textContent, title: v("jobTitle"), company: v("companyName"), location: v("location"), description: v("roleDescription"), current: current ? current.checked : null, from: date("startDate") ?? date("firstYearAttended"), to: date("endDate") ?? date("lastYearAttended"), school: v("schoolName"), degree: v("degree"), field: v("fieldOfStudy"), gpa: v("gradeAverage") };
}))`;

type Shown = { name: string; title: string | null; company: string | null; location: string | null; description: string | null; current: boolean | null; from: string | null; to: string | null; school: string | null; degree: string | null; field: string | null; gpa: string | null };

describe.skipIf(!existsSync(BROWSER.chromePath))("Workday entries in a real browser", () => {
  let chrome: ChildProcess;
  let port = 0;
  let dir = "";

  beforeAll(async () => {
    port = await freePort();
    dir = mkdtempSync(path.join(tmpdir(), "jev-chrome-"));
    chrome = spawn(BROWSER.chromePath, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--window-size=1280,2000", "about:blank"], { stdio: "ignore", env: childEnv() });
    for (let i = 0; i < 80; i++) {
      if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) return;
      await sleep(250);
    }
    throw new Error("headless Chrome did not start");
  }, 30_000);

  afterAll(async () => {
    chrome?.kill();
    await sleep(300);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  async function open(html = experiencePage()): Promise<Page> {
    const context = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as Target;
    const page = await Page.attach(context);
    await page.navigate(`data:text/html,${encodeURIComponent(html)}`);
    await sleep(300);
    await install(page);
    return page;
  }

  it("adds every job and degree of the profile, typed from the profile and read back", async () => {
    const page = await open();
    const { reports, added, holds } = await addWorkdayEntries(page, profile, job, choose);
    expect(holds).toEqual([]);
    expect(added).toBe(true);
    expect(reports.map((r) => r.action)).toEqual(["fill", "fill", "fill", "fill"]);
    const shown = JSON.parse(await page.evaluate<string>(PAGE_STATE)) as Shown[];
    expect(shown.map((s) => s.name)).toEqual(["Work Experience 1", "Work Experience 2", "Education 1", "Education 2"]);
    // A job held now: ticked, with no To date.
    expect(shown[0]).toMatchObject({ title: "Research Chemist", company: "Sample Labs", location: "Edmonton, AB", current: true, from: "09/2026", to: null, description: "- Ran sample assays.\n- Kept the lab notebook." });
    const past = example.experience[0]!;
    expect(shown[1]).toMatchObject({ title: past.title, company: past.company, current: false, from: "05/2026", to: "08/2026" });
    // The GPA is not volunteered: the example profile says to give it only where a form will not go on without it.
    expect(shown[2]).toMatchObject({ school: "University of Alberta", degree: "Bachelor's Degree", field: "Computing Science", gpa: "", from: "2024", to: "2027" });
    // The form's Field of Study list has no "Chemical Biology": the box is left empty, never given a near option, and the entry is kept.
    expect(shown[3]).toMatchObject({ school: "Example Institute", degree: "Doctorate (PhD)", field: "Select One", from: "2027", to: "2031" });
    expect(reports[3]?.note).toMatch(/Field of Study left blank: no option matches "Chemical Biology"/);
    expect(reports[2]?.note).toBe("added from your profile");
    page.close();
  }, 120_000);

  it("keeps the blocks' boxes out of the dump, and the rest of the page in it", async () => {
    const page = await open();
    await addWorkdayEntries(page, profile, job, choose);
    const labels = (await dump(page)).fields.map((f) => f.label);
    expect(labels).toContain("LinkedIn");
    expect(labels.some((l) => /job title|company|school|degree|role description/i.test(l))).toBe(false);
    page.close();
  }, 120_000);

  it("deletes a block it cannot fill truthfully, and reports why", async () => {
    const page = await open();
    const none: ChooseDegree = async () => null;
    const { reports, holds } = await addWorkdayEntries(page, profile, job, none);
    expect(holds).toEqual([]);
    const education = reports.filter((r) => r.label.startsWith("Education"));
    expect(education.map((r) => r.action)).toEqual(["failed", "failed"]);
    expect(education[0]?.note).toMatch(/Degree list/);
    const shown = JSON.parse(await page.evaluate<string>(PAGE_STATE)) as Shown[];
    expect(shown.map((s) => s.name)).toEqual(["Work Experience 1", "Work Experience 2"]);
    page.close();
  }, 120_000);

  it("clicks Add once more when the first click draws nothing, and draws one entry", async () => {
    const page = await open(experiencePage({ deafAdds: 1 }));
    const { reports, holds } = await addWorkdayEntries(page, profile, job, choose);
    expect(holds).toEqual([]);
    expect(reports.map((r) => r.action)).toEqual(["fill", "fill", "fill", "fill"]);
    const shown = JSON.parse(await page.evaluate<string>(PAGE_STATE)) as Shown[];
    expect(shown.map((s) => s.name)).toEqual(["Work Experience 1", "Work Experience 2", "Education 1", "Education 2"]);
    page.close();
  }, 120_000);

  it("takes a required box the form removed after another answer as switched off, and only that", async () => {
    // Workday's "describe the agreement" box, there while the question says Yes and gone once it says No.
    const page = await open(`<!doctype html><html><body><form>
      <label for="q">Have you entered into an employee agreement?</label><select id="q" required><option>Yes</option><option>No</option></select>
      <div id="more"><label for="d">Please describe your responsibilities for this company:</label><textarea id="d" required></textarea></div>
      <button type="submit">Submit</button></form>
      <script>document.getElementById("q").addEventListener("change", (e) => { if (e.target.value === "No") document.getElementById("more").remove(); });</script></body></html>`);
    const plan = { fields: (await dump(page)).fields.map((f) => ({ selector: f.selector, kind: f.kind, label: f.label })) };
    expect(plan.fields.map((f) => f.kind)).toEqual(["select", "textarea"]);
    expect(await statesNow(page, plan)).toEqual(["on", "on"]);
    await page.evaluate(`(() => { const s = document.getElementById("q"); s.value = "No"; s.dispatchEvent(new Event("change")); })()`);
    expect(await statesNow(page, plan)).toEqual(["on", "off"]);
    // A page that is not the same form any more proves nothing: what is not found stays missing.
    await page.evaluate(`document.body.innerHTML = "<p>Something went wrong</p>"`);
    expect(await statesNow(page, plan)).toEqual(["missing", "missing"]);
    page.close();
  }, 60_000);

  it("puts the pointer on the option before pressing it, for a list that takes the row under the pointer", async () => {
    // Workday's menu opens over its own button and takes the row the pointer rests on, whatever row was pressed.
    const rows = ["Select One", "American Indian or Alaska Native (not Hispanic or Latino)", "Asian (not Hispanic or Latino)", "Black or African American (not Hispanic or Latino)", "Hispanic or Latino (United States of America)", "White (not Hispanic or Latino)"];
    const page = await open(`<!doctype html><html><body style="margin:0"><div data-automation-id="applyFlowPage" style="padding-top:200px">
      <label for="race">Please select the race/ethnicity which most accurately describes how you identify yourself.</label>
      <button id="race" type="button" aria-haspopup="listbox" aria-controls="race-list" style="display:block;height:24px">Select One</button>
      <ul id="race-list" role="listbox" style="display:none;position:absolute;left:0;margin:0;padding:0;list-style:none;background:#fff">${rows.map((r) => `<li role="option" style="height:24px;line-height:24px">${r}</li>`).join("")}</ul>
      <button type="button" data-automation-id="pageFooterNextButton">Save and Continue</button></div>
      <script>
        let px = -1, py = -1;
        document.addEventListener("mousemove", (e) => { px = e.clientX; py = e.clientY; }, true);
        document.addEventListener("mousedown", (e) => { if (e.isTrusted) { px = e.clientX; py = e.clientY; } }, true);
        const b = document.getElementById("race"), list = document.getElementById("race-list");
        b.addEventListener("click", () => { const r = b.getBoundingClientRect(); list.style.top = (r.top + scrollY) + "px"; list.style.display = "block"; });
        for (const li of list.children) li.addEventListener("click", (e) => {
          const under = document.elementFromPoint(px, py);
          const row = under && under.closest && under.closest("#race-list li") || e.currentTarget;
          b.textContent = row.textContent; list.style.display = "none";
        });
      </script></body></html>`);
    const failed = await applyFills(page, [{ selector: "#race", kind: "combobox", value: "Hispanic or Latino" }], profile);
    expect(failed).toEqual([]);
    expect(await page.evaluate<string>(`document.getElementById("race").textContent`)).toBe(rows[4]);
    page.close();
  }, 60_000);

  it("leaves a section that already holds entries as it is", async () => {
    const page = await open();
    await addWorkdayEntries(page, profile, job, choose);
    const again = await addWorkdayEntries(page, profile, job, choose);
    expect(again.added).toBe(false);
    expect(again.reports.map((r) => [r.label, r.action])).toEqual([
      ["Work Experience", "skip"],
      ["Education", "skip"],
    ]);
    page.close();
  }, 120_000);
});

describe("the Degree list choice", () => {
  // A stand-in for JEV that answers with a fixed choice and records what it was asked.
  const jevSaying = (choice: string, confidence: number) => {
    const asked: { state: unknown; criteria: Record<string, string> }[] = [];
    const jev = {
      decide: async (state: unknown, questions: Record<string, { criteria?: Record<string, string> }>) => {
        asked.push({ state, criteria: questions.degree?.criteria ?? {} });
        return { degree: { type: "choice", choice, probabilities: {}, confidence } };
      },
    } as unknown as JevClient;
    return { jev, asked };
  };
  const block = workdayBlocks(profile).find((b) => b.degree === "Doctor of Philosophy")!;

  it("takes the option JEV names, and offers no placeholder as a choice", async () => {
    const { jev, asked } = jevSaying("option_4", 0.9);
    expect(await degreeChooser(jev)(block, ["Select One", ...DEGREES])).toBe("Doctorate (PhD)");
    expect(Object.values(asked[0]!.criteria).join(" ")).not.toMatch(/Select One/);
    expect(asked[0]!.state).toEqual({ degree: "Doctor of Philosophy", field: "Chemical Biology" });
  });

  it("picks nothing when JEV is unsure or says no option fits", async () => {
    expect(await degreeChooser(jevSaying("option_4", 0.3).jev)(block, DEGREES)).toBeNull();
    expect(await degreeChooser(jevSaying("none", 0.95).jev)(block, DEGREES)).toBeNull();
  });
});

describe("the blocks a profile gives", () => {
  it("lists the jobs then the degrees, with the dates as year and month", () => {
    const blocks = workdayBlocks(profile);
    expect(blocks.map((b) => b.section)).toEqual(["experience", "experience", "education", "education"]);
    expect(blocks[0]).toMatchObject({ current: true, from: { year: 2026, month: 9 }, to: null });
    expect(blocks[3]).toMatchObject({ degree: "Doctor of Philosophy", from: { year: 2027, month: 9 }, to: { year: 2031, month: 6 } });
  });
});
