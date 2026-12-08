import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Command, CommanderError } from "commander";
import { describe, expect, it } from "vitest";
import { DOCUMENTS } from "../src/config.js";
import { ProfileSchema, type Profile } from "../src/profile/schema.js";
import type { QueueEntry } from "../src/jobs/queue.js";
import { acceptable, fitPages, type Measure } from "../src/documents/fit.js";
import { markerColor, pageFill, pdfLayout, sectionBreaks } from "../src/documents/pdfLayout.js";
import { buildPool, contentAt, emphasisFor, extrasOf, keywordReport, monthsIn, postingOf, publicationsOf, sentencesOf, stepsOf } from "../src/documents/select.js";
import { buildRecruiterResume, densityCss, headProblems, keepHeldSkills, layoutCss, profileHead, recruiterClaims, recruiterHtml, type Head } from "../src/documents/recruiter.js";
import { parseBuilder, parsePages, resumeModeFor } from "../src/documents/tailor.js";
import { checkTemplate } from "../src/documents/templates.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));

/** The example profile as a made-up chemist: every name, place and number here is invented. */
const chemist: Profile = ProfileSchema.parse({
  ...example,
  education: [{ ...example.education[0], degree: "Ph.D.", field: "Chemistry", school: "Example University", startYear: 2019, gradYear: 2024, gradMonth: 5, status: "completed" }],
  experience: [
    {
      company: "Example Institute",
      title: "Postdoctoral Researcher",
      location: "Springfield",
      start: "2024-09",
      end: "present",
      current: true,
      bullets: [
        "Designs and synthesizes ligand libraries for catalysis screening.",
        "Develops HPLC and LC-MS methods for impurity profiling of reaction mixtures across 40 samples a week.",
        "Mentors two junior researchers in purification technique.",
      ],
    },
    {
      company: "Example University",
      title: "Graduate Researcher",
      location: "Springfield",
      start: "2019-09",
      end: "2024-05",
      current: false,
      bullets: [
        "Completed multi-step syntheses of 10 to 12 steps using Schlenk line technique.",
        "Characterized compounds by NMR, HRMS and UV-Vis.",
        "Built a Python and RDKit pipeline to rank 3,000 candidate structures.",
      ],
    },
    {
      company: "Evalco",
      title: "Chemistry Expert (contract)",
      location: "Remote",
      start: "2024-01",
      end: "present",
      current: true,
      bullets: ["Writes chemistry benchmark questions and rubrics used to evaluate large language models."],
    },
  ],
  projects: [{ name: "Solubility Model", role: "Owner", start: "2024-01", end: "present", bullets: ["Trained a scikit-learn model on 1,200 measured solubilities.", "Reported cross-validation results to the group."] }],
  skills: { languages: ["Python"], frameworks: ["RDKit", "pandas"], tools: ["HPLC", "LC-MS", "NMR", "ChemDraw"] },
  summary: "Canadian citizen open to relocating. Synthetic chemist with HPLC, LC-MS and NMR experience and Python for data work. Two peer-reviewed publications.",
  facts: [
    "Two peer-reviewed publications: first author in Example Letters (2024), fifth author in Journal of Examples (2022).",
    "Example Fellowship, 2020 to 2022. Wrote the fellowship proposal.",
    "Presented a poster at the Example Chemistry Meeting, 2023.",
    "Research setting only, not GMP.",
    "Salary: a minimum of 80,000.",
  ],
});

const entry = (title: string, description: string, kind?: string): QueueEntry =>
  ({
    job: { id: "job1", company: "Acme Pharma", title, description, url: "https://example.com/job", locations: [] },
    fit: kind ? { score: 0.5, decision: "apply", skipReason: null, reasons: [], components: {}, locationTier: "us", answers: { resume_kind: { type: "choice", choice: kind } } } : null,
  }) as unknown as QueueEntry;

const ANALYTICAL = entry("Scientist II, Analytical Development", "Develop HPLC and LC-MS methods, impurity profiling, characterization by NMR. GMP experience preferred. Method validation.", "analytical");
const LLM = entry("Chemistry Expert, Model Evaluation", "Write benchmark questions and rubrics to evaluate large language models (LLMs) on chemistry.", "nonbench");

describe("choosing the emphasis of a job", () => {
  it("takes JEV's resume_kind, reads data and model titles as computational, and falls back to the posting", () => {
    expect(emphasisFor(ANALYTICAL)).toBe("analytical");
    expect(emphasisFor(entry("Machine Learning Scientist II", "", "nonbench"))).toBe("computational");
    expect(emphasisFor(entry("Associate Scientist", "Python, machine learning, RDKit, QSAR and SQL for cheminformatics.", "nonbench"))).toBe("computational");
    expect(emphasisFor(entry("Solution Consultant", "Customer-facing role for lab software.", "nonbench"))).toBe("nonbench");
    expect(emphasisFor(entry("Scientist I, Medicinal Chemistry", "synthesis of small molecules"))).toBe("synthetic");
  });
});

describe("selecting content for a job", () => {
  it("puts the bullet that answers the posting first, keeps the profile's words, and lists what the profile lacks", () => {
    const pool = buildPool(chemist, ANALYTICAL);
    const postdoc = pool.main.find((r) => r.title === "Postdoctoral Researcher");
    expect(postdoc?.bullets[0]?.text).toMatch(/HPLC and LC-MS methods/);
    const all = pool.main.flatMap((r) => r.bullets.map((b) => b.text));
    for (const b of all) expect(chemist.experience.flatMap((e) => e.bullets)).toContain(b);
    // "not GMP" in the facts is a denial, never a claim: GMP is missing, HPLC is covered.
    expect(pool.missing).toContain("GMP");
    expect(pool.missing).toContain("Method validation");
    expect(pool.covered).not.toContain("GMP");
  });

  it("keeps work training AI models out of the lead for a bench job, and lets it lead for a job about it", () => {
    expect(buildPool(chemist, ANALYTICAL).main.map((r) => r.org)).not.toContain("Evalco");
    expect(buildPool(chemist, ANALYTICAL).additional.map((r) => r.org)).toContain("Evalco");
    expect(buildPool(chemist, LLM).main.map((r) => r.org)).toContain("Evalco");
    // For the bench job it stays one line: no step ever gives it a bullet.
    const bench = buildPool(chemist, ANALYTICAL);
    const full = contentAt(bench, stepsOf(bench), stepsOf(bench).length);
    expect(full.additional.find((e) => e.role.org === "Evalco")?.bullets).toEqual([]);
  });

  it("does not read a machine learning job as one about training AI models, and weighs a long post over a short contract", () => {
    const ml = entry("Machine Learning Scientist, Drug Discovery", "Python, RDKit and machine learning models for compound potency.", "nonbench");
    expect(buildPool(chemist, ml).main.map((r) => r.org)).not.toContain("Evalco");
    expect(monthsIn("2019-09", "2024-05", false)).toBe(57);
    expect(monthsIn("2024-01", "present", true, new Date(2024, 11, 1))).toBe(12);
    expect(monthsIn("sometime", "later", false)).toBe(12);
  });

  it("adds content one step at a time, each level holding everything the level before it held", () => {
    const pool = buildPool(chemist, ANALYTICAL);
    const steps = stepsOf(pool);
    expect(steps.length).toBeGreaterThan(4);
    const size = (level: number) => {
      const c = contentAt(pool, steps, level);
      return [...c.main, ...c.additional, ...c.projects].reduce((n, e) => n + e.bullets.length, 0) + c.publications.length + Object.values(c.extras).flat().length + c.skills.flatMap((g) => g.items).length + c.main.length;
    };
    for (let l = 1; l <= steps.length; l++) expect(size(l)).toBeGreaterThanOrEqual(size(l - 1));
    // Within a job, bullets are added in rank order.
    const full = contentAt(pool, steps, steps.length);
    const postdoc = full.main.find((e) => e.role.title === "Postdoctoral Researcher");
    expect(postdoc?.bullets).toEqual(pool.main.find((r) => r.title === "Postdoctoral Researcher")?.bullets.map((b) => b.text));
  });

  it("reads publications from a fact with the author positions as given, and optional sections from facts", () => {
    expect(publicationsOf(chemist).map((p) => p.line)).toEqual(["Example Letters, 2024. First author.", "Journal of Examples, 2022. Fifth author."]);
    const extras = extrasOf(chemist);
    expect(extras.honors).toEqual(["Example Fellowship, 2020 to 2022. Wrote the fellowship proposal."]);
    expect(extras.presentations).toEqual(["Presented a poster at the Example Chemistry Meeting, 2023."]);
    // Salary, citizenship and a denial never become a line.
    expect(Object.values(extras).flat().join(" ")).not.toMatch(/salary|citizen|GMP/i);
  });

  it("prints whole citations with the candidate's name in bold on a bench resume, the short form on a non-bench one", () => {
    const last = chemist.name.last;
    const withTitles: Profile = {
      ...chemist,
      publications: [
        { authors: `Doe, J; ${last}, A; Roe, K`, title: "An Example Route to Ligands", journal: "Example Letters", year: 2024, position: "second" },
        { authors: `${last}, A; Doe, J`, title: "A Review of Examples", journal: "Journal of Examples", year: 2022, note: "review" },
      ],
    };
    const bench = buildPool(withTitles, ANALYTICAL).publications;
    expect(bench[0]).toEqual({ text: `Doe, J; ${last}, A; Roe, K. An Example Route to Ligands. Example Letters, 2024.`, lead: "Doe, J; ", me: `${last}, A`, tail: "; Roe, K. An Example Route to Ligands. Example Letters, 2024." });
    expect(bench[1]?.me).toBe(`${last}, A`);
    const short = buildPool(withTitles, entry("Solution Consultant", "Customer-facing role for lab software.", "nonbench")).publications;
    expect(short.map((p) => p.text)).toEqual(["Example Letters, 2024. Second author.", "Journal of Examples, 2022 (review)."]);
    expect(short.every((p) => p.me === "")).toBe(true);
    // The titles are the profile's own words, so the truth gate holds them.
    const pool = keepHeldSkills(buildPool(withTitles, ANALYTICAL), withTitles);
    const c = contentAt(pool, stepsOf(pool), stepsOf(pool).length);
    expect(recruiterClaims(withTitles, c, profileHead(withTitles, pool, postingOf(ANALYTICAL)), "")).toEqual([]);
    expect(recruiterHtml(withTitles, c, profileHead(withTitles, pool, postingOf(ANALYTICAL)), DOCUMENTS.recruiter.densities[2] as Parameters<typeof densityCss>[0])).toContain(`<strong>${last}, A</strong>`);
  });

  it("groups skills, leading with the group the job's emphasis needs", () => {
    const pool = buildPool(chemist, ANALYTICAL);
    expect(pool.groups[0]?.label).toBe("Analytical");
    expect(pool.groups[0]?.items.map((i) => i.text)).toEqual(expect.arrayContaining(["HPLC", "LC-MS", "NMR"]));
  });

  it("splits sentences without breaking a degree or a title", () => {
    expect(sentencesOf("Ph.D. in Chemistry. Advisor Dr. Example Person. Foundational SQL. Kaggle coursework.")).toEqual(["Ph.D. in Chemistry.", "Advisor Dr. Example Person.", "Foundational SQL.", "Kaggle coursework."]);
  });
});

/** A made-up layout: each level adds height, each tighter density takes some away. Heights are in pages. */
const fakeMeasure = (base: number, perLevel: number, densityGain = 0.06) => async (level: number, density: number): Promise<Measure> => {
  const h = (base + perLevel * level) * (1 - densityGain * density);
  const pages = Math.max(1, Math.ceil(h - 1e-9));
  const fill = Array.from({ length: pages }, (_, i) => (i < pages - 1 ? 0.98 : Math.max(0.05, h - (pages - 1))));
  return { pages, fill };
};

describe("fitting the page count", () => {
  const limits = DOCUMENTS.recruiter.fit;
  it("fills two pages exactly, page one full, and never runs to a third", async () => {
    const r = await fitPages(2, 40, 5, fakeMeasure(0.8, 0.05), limits);
    expect(r.measure.pages).toBe(2);
    expect(r.exact).toBe(true);
    expect(r.measure.fill[0]).toBeGreaterThanOrEqual(limits.firstPageMin);
    expect(r.renders).toBeLessThanOrEqual(limits.maxRenders + 6);
  });
  it("fits one page with as much as it holds", async () => {
    const r = await fitPages(1, 40, 5, fakeMeasure(0.6, 0.02), limits);
    expect(r.measure.pages).toBe(1);
    expect(r.exact).toBe(true);
    expect(r.measure.fill[0]).toBeGreaterThanOrEqual(limits.onePageMin);
    expect(r.level).toBeGreaterThan(10);
  });
  it("prefers air to the least relevant lines: worth decides between more content and looser spacing", async () => {
    const tight = await fitPages(1, 40, 5, fakeMeasure(0.6, 0.02), { ...limits, densityStepWorth: 0 }, (l) => l);
    const airy = await fitPages(1, 40, 5, fakeMeasure(0.6, 0.02), { ...limits, densityStepWorth: 100 }, (l) => l);
    expect(tight.level).toBeGreaterThanOrEqual(airy.level);
    expect(airy.density).toBeLessThanOrEqual(tight.density);
  });
  it("fails closed to one full page when there is not enough for two", async () => {
    const r = await fitPages(2, 10, 5, fakeMeasure(0.4, 0.04), limits);
    expect(r.measure.pages).toBe(1);
    expect(r.exact).toBe(false);
    expect(r.note).toMatch(/one full page/);
  });
  it("fails closed to two pages, never cramped type, when even the least content runs over one", async () => {
    const r = await fitPages(1, 10, 5, fakeMeasure(1.5, 0.05), limits);
    expect(r.measure.pages).toBe(2);
    expect(r.exact).toBe(false);
    expect(r.note).toMatch(/rather than cramped/);
  });
  it("never accepts two pages where a section runs from page one onto page two", () => {
    expect(acceptable({ pages: 2, fill: [0.99, 0.5], split: true }, 2)).toBe(false);
    expect(acceptable({ pages: 2, fill: [0.99, 0.5], split: false }, 2)).toBe(true);
  });
  it("keeps sections whole: backs off a step when that lets a section end on page one", async () => {
    // Above level 12 the last section on page one runs across; at 12 and below it ends on page one, full.
    const measure = async (level: number): Promise<Measure> => (level > 12 ? { pages: 2, fill: [0.99, 0.6], split: true, page1Sections: 3 } : level >= 10 ? { pages: 2, fill: [0.96, 0.5], split: false, page1Sections: 3 } : { pages: 1, fill: [0.9] });
    const r = await fitPages(2, 16, 1, measure, limits);
    expect(r.exact).toBe(true);
    expect(r.measure.split).toBe(false);
    expect(r.level).toBe(12);
    expect(r.stretch).toBeNull();
  });
  it("spreads the gap a whole section leaves at the foot of page one over page one's spacing", async () => {
    const measure = async (_l: number, _d: number, stretch?: { frac: number; sections: number }): Promise<Measure> => ({ pages: 2, fill: [0.86 + (stretch?.frac ?? 0), 0.5], split: false, page1Sections: 3 });
    const r = await fitPages(2, 6, 2, measure, limits);
    expect(r.exact).toBe(true);
    expect(r.stretch?.sections).toBe(3);
    expect(r.measure.fill[0]).toBeGreaterThanOrEqual(limits.firstPageMin);
  });
  it("does not spread a gap too large to look right", async () => {
    const measure = async (_l: number, _d: number, stretch?: { frac: number; sections: number }): Promise<Measure> => ({ pages: 2, fill: [0.6 + (stretch?.frac ?? 0), 0.5], split: false, page1Sections: 2 });
    const r = await fitPages(2, 6, 2, measure, limits);
    expect(r.stretch).toBeNull();
    expect(r.exact).toBe(false);
  });
  it("judges a layout by its measured pages and fill", () => {
    expect(acceptable({ pages: 2, fill: [0.97, 0.4] }, 2)).toBe(true);
    expect(acceptable({ pages: 2, fill: [0.7, 0.9] }, 2)).toBe(false);
    expect(acceptable({ pages: 3, fill: [1, 1, 0.1] }, 2)).toBe(false);
    expect(acceptable({ pages: 1, fill: [0.5] }, 1)).toBe(false);
  });
  it("never sets type below the readable floor", () => {
    for (const d of DOCUMENTS.recruiter.densities) {
      expect(d.fontPt).toBeGreaterThanOrEqual(DOCUMENTS.recruiter.minFontPt);
      expect(densityCss({ ...d, fontPt: 6 })).toContain(`--fs: ${DOCUMENTS.recruiter.minFontPt}pt`);
    }
  });
});

/** A two-page PDF the way Chrome writes one: a flipped transform, then text placed in CSS pixels. */
const fakePdf = (compress: boolean) => {
  const page = (offsetY: number, ys: number[]) => `.24 0 0 -.24 0 792 cm q 150 150 2250 3000 re W* n q 3.125 0 0 3.125 150 ${offsetY} cm BT /F1 14 Tf ${ys.map((y) => `1 0 0 -1 0 ${y} Tm <0001> Tj`).join(" ")} ET Q Q`;
  const streams = [page(150, [28, 361, 934]), page(-2850, [973, 1200])];
  const objs: string[] = [];
  objs.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj");
  objs.push("2 0 obj << /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >> endobj");
  objs.push("3 0 obj << /Type /Page /MediaBox [0 0 612 792] /Contents 5 0 R /Parent 2 0 R >> endobj");
  objs.push("4 0 obj << /Type /Page /MediaBox [0 0 612 792] /Contents 6 0 R /Parent 2 0 R >> endobj");
  const parts: Buffer[] = [Buffer.from(`%PDF-1.4\n${objs.join("\n")}\n`, "latin1")];
  streams.forEach((s, i) => {
    const body = compress ? deflateSync(Buffer.from(s, "latin1")) : Buffer.from(s, "latin1");
    parts.push(Buffer.from(`${5 + i} 0 obj << ${compress ? "/Filter /FlateDecode " : ""}/Length ${body.length} >> stream\n`, "latin1"), body, Buffer.from("\nendstream endobj\n", "latin1"));
  });
  parts.push(Buffer.from("%%EOF", "latin1"));
  return Buffer.concat(parts);
};

describe("measuring a printed PDF", () => {
  for (const compress of [false, true]) {
    it(`finds each page's top and bottom line of text${compress ? " in a compressed stream" : ""}`, () => {
      const pages = pdfLayout(fakePdf(compress));
      expect(pages).toHaveLength(2);
      // 28 CSS px under a 0.5in margin is 36 + 21 = 57pt from the top, 735 from the bottom.
      expect(pages[0]?.top).toBeCloseTo(735, 3);
      expect(pages[0]?.bottom).toBeCloseTo(792 - 36 - 934 * 0.75, 3);
      const fill = pageFill(pages, 36, 0);
      expect(fill[0]).toBeCloseTo((934 * 0.75) / 720, 3);
      // Page two is offset by one printable height (960 px): 1200 px is 240 px down page two.
      expect(fill[1]).toBeCloseTo((240 * 0.75) / 720, 3);
    });
  }
  it("reads where each section starts from the marker colour of its heading", () => {
    // Page two: a heading drawn in section 4's marker colour is its topmost line, so no section runs across.
    const s = (marked: boolean) => `BT /F1 10 Tf ${marked ? `${(4 / 255).toFixed(6)} ${(2 / 255).toFixed(6)} ${(3 / 255).toFixed(6)} rg` : "0.1 0.1 0.1 rg"} 1 0 0 1 50 740 Tm <0001> Tj 0.1 0.1 0.1 rg 1 0 0 1 50 700 Tm <0001> Tj ET`;
    const pdf = (marked: boolean) =>
      Buffer.from(
        [
          "%PDF-1.4",
          "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
          "2 0 obj << /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >> endobj",
          "3 0 obj << /Type /Page /MediaBox [0 0 612 792] /Contents 5 0 R /Parent 2 0 R >> endobj",
          "4 0 obj << /Type /Page /MediaBox [0 0 612 792] /Contents 6 0 R /Parent 2 0 R >> endobj",
          `5 0 obj << /Length ${s(true).length} >> stream\n${s(true)}\nendstream endobj`,
          `6 0 obj << /Length ${s(marked).length} >> stream\n${s(marked)}\nendstream endobj`,
          "%%EOF",
        ].join("\n"),
        "latin1",
      );
    const whole = pdfLayout(pdf(true));
    expect(whole[1]?.marks.map((m) => m.section)).toEqual([4]);
    expect(sectionBreaks(whole)).toEqual({ split: false, page1Sections: 1 });
    // Page two begins with body text: the section before it ran across.
    expect(sectionBreaks(pdfLayout(pdf(false))).split).toBe(true);
  });
  it("marks each heading in a measuring print and widens only page one's gaps when stretching", () => {
    const d = DOCUMENTS.recruiter.densities[2] as Parameters<typeof densityCss>[0];
    const sections = [
      { isEntries: false, entries: [] },
      { isEntries: true, entries: [{ compact: false }, { compact: false }, { compact: false }] },
      { isEntries: false, entries: [] },
    ];
    const css = layoutCss(sections, { marks: true, stretch: { frac: 0.03, sections: 2 }, density: d });
    expect(css).toContain(`section:nth-of-type(1) > h2 { color: ${markerColor(1)} !important; }`);
    expect(css).toContain("section:nth-of-type(n+2):nth-of-type(-n+2) > h2");
    expect(css).toContain("section:nth-of-type(-n+2) .entry:not(.first)");
    // One section gap and two job gaps share the gap, each widened by no more than the cap.
    const each = Number(/calc\(var\(--sec\) \+ ([\d.]+)pt\)/.exec(css)?.[1]);
    expect(each).toBeGreaterThan(0);
    expect(each).toBeLessThanOrEqual(DOCUMENTS.recruiter.stretchMaxGapPt);
    expect(layoutCss(sections, { density: d })).toBe("");
  });
  it("reads a page with no text as empty", () => {
    expect(pageFill([{ width: 612, height: 792, top: null, bottom: null, glyphs: 0, marks: [] }], 36)).toEqual([0]);
  });
});

describe("the truth gate on the recruiter resume", () => {
  const pool = keepHeldSkills(buildPool(chemist, ANALYTICAL), chemist);
  const steps = stepsOf(pool);
  const full = contentAt(pool, steps, steps.length);
  const posting = `${ANALYTICAL.job.company} ${ANALYTICAL.job.title} ${ANALYTICAL.job.description}`;
  const head = (headline: string, summary: string): Head => ({ headline, summary, source: "writer", covered: [], missing: [] });
  const clean = head(
    "Ph.D. Chemist | Analytical Development, HPLC and LC-MS",
    "Ph.D. chemist who develops HPLC and LC-MS methods for impurity profiling of reaction mixtures, with multi-step syntheses of 10 to 12 steps and characterization by NMR, HRMS and UV-Vis. Python and RDKit for data work.",
  );

  it("passes a page made of the profile's own words and a summary that keeps to its facts", () => {
    expect(recruiterClaims(chemist, full, clean, posting)).toEqual([]);
    expect(recruiterClaims(chemist, full, profileHead(chemist, pool, postingOf(ANALYTICAL)), posting)).toEqual([]);
  });

  it("names an invented number, tool, and a regulated-laboratory claim", () => {
    const bad = recruiterClaims(chemist, full, head(clean.headline, `${clean.summary} Validated 95 methods in Empower under GMP.`), posting);
    expect(bad.join(" | ")).toMatch(/95/);
    expect(bad.join(" | ")).toMatch(/Empower/);
    expect(bad.join(" | ")).toMatch(/GMP/);
  });

  it("refuses a dash as punctuation, first person, AI-training work for a bench job, and a paper given the wrong author position", () => {
    const p = (summary: string) => headProblems({ headline: clean.headline, summary: `${clean.summary} ${summary}` }, chemist, posting);
    expect(p("Careful \u2014 and thorough.")).toContain("a dash used as punctuation");
    expect(p("I build methods.")).toContain("first person in the summary");
    expect(p("Writes benchmark questions for large language models.").join(" ")).toMatch(/AI models/);
    expect(p("First author in Journal of Examples.").join(" ")).toMatch(/Journal of Examples paper described as first author/);
    expect(headProblems(clean, chemist, LLM.job.description ?? "").join(" ")).not.toMatch(/AI models/);
  });

  it("uses the writer's headline when it passes, and the profile's when the writer claims what the profile does not say", async () => {
    const measure = async (): Promise<Measure> => ({ pages: 1, fill: [0.9] });
    const honest = JSON.stringify({ headline: clean.headline, summary: clean.summary, keywordsCovered: ["HPLC"], keywordsMissing: ["GMP"] });
    const r1 = await buildRecruiterResume(chemist, ANALYTICAL, { pages: 1, outPdf: "unused.pdf", writer: true, write: async () => honest, measure });
    expect(r1.head.source).toBe("writer");
    expect(r1.pdf).toBeNull();
    const liar = JSON.stringify({ headline: clean.headline, summary: `${clean.summary} Ran GMP release testing on 500 lots in Empower.` });
    const r2 = await buildRecruiterResume(chemist, ANALYTICAL, { pages: 1, outPdf: "unused.pdf", writer: true, write: async () => liar, measure });
    expect(r2.head.source).toBe("profile");
    expect(r2.headProblems.join(" ")).toMatch(/GMP/);
    expect(recruiterClaims(chemist, r2.content, r2.head, posting)).toEqual([]);
    expect(r2.missing).toContain("GMP");
  });

  it("renders every section with the standard names and escapes what it prints", () => {
    const html = recruiterHtml(chemist, full, { ...clean, summary: `${clean.summary} <b>` }, DOCUMENTS.recruiter.densities[0]!);
    for (const h of ["Summary", "Skills", "Experience", "Education", "Publications"]) expect(html).toContain(`<h2>${h}</h2>`);
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it("is a template a person may register, and one the plain view still renders", () => {
    const resume = readFileSync(new URL("../src/documents/templates/recruiter/resume.html", import.meta.url), "utf8");
    const cover = readFileSync(new URL("../src/documents/templates/recruiter/cover.html", import.meta.url), "utf8");
    expect(checkTemplate(resume, cover)).toEqual([]);
  });

  it("reports what the posting asks for and the profile does not hold", () => {
    const k = keywordReport(chemist, postingOf(entry("Scientist", "GLP, ELISA and HPLC experience required")));
    expect(k.missing).toEqual(expect.arrayContaining(["GLP", "ELISA"]));
  });
});

describe("the tailor command's options", () => {
  it("takes 1, 2 or auto pages and a known builder, and nothing else", () => {
    expect(parsePages("1")).toBe(1);
    expect(parsePages("2")).toBe(2);
    expect(parsePages("AUTO")).toBe("auto");
    expect(() => parsePages("3")).toThrow(/1, 2 or auto/);
    expect(parseBuilder("recruiter")).toBe("recruiter");
    expect(() => parseBuilder("fancy")).toThrow(/recruiter, library or draft/);
  });

  it("are refused by the command line itself, with the option named", async () => {
    const run = async (args: string[]) => {
      let got: { pages?: unknown; builder?: unknown } = {};
      const cmd = new Command().exitOverride().configureOutput({ writeErr: () => undefined, writeOut: () => undefined });
      cmd.command("tailor <ids...>").option("--pages <n>", "", parsePages).option("--builder <name>", "", parseBuilder).action((_ids: string[], o: typeof got) => void (got = o));
      await cmd.parseAsync(["node", "jev", "tailor", "abc", ...args]);
      return got;
    };
    expect(await run(["--pages", "2"])).toEqual({ pages: 2 });
    expect(await run(["--pages", "1", "--builder", "recruiter"])).toEqual({ pages: 1, builder: "recruiter" });
    await expect(run(["--pages", "4"])).rejects.toBeInstanceOf(CommanderError);
    await expect(run(["--builder", "word"])).rejects.toThrow(/--builder takes/);
  });

  it("chooses the resume from the command, then the profile's standing choice, then the library or the draft", () => {
    expect(resumeModeFor(example, { pages: 2 })).toEqual({ builder: "recruiter", pages: 2 });
    expect(resumeModeFor(example)).toEqual({ builder: "draft", pages: "auto" });
    const withLibrary = { ...example, resumeLibrary: [{ kind: "analytical" as const, docx: "x.docx" }] };
    expect(resumeModeFor(withLibrary)).toEqual({ builder: "library", pages: "auto" });
    const standing = { ...withLibrary, resumeBuilder: { use: "recruiter" as const, pages: 1 as const } };
    expect(resumeModeFor(standing)).toEqual({ builder: "recruiter", pages: 1 });
    expect(resumeModeFor(standing, { pages: 2 })).toEqual({ builder: "recruiter", pages: 2 });
    expect(resumeModeFor(standing, { builder: "library" })).toEqual({ builder: "library", pages: 1 });
  });
});
