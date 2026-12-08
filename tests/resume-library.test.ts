import { describe, expect, it } from "vitest";
import { buildOps, checkEdits, fixYears, jsonIn, parseStructure, resumeKindFor, verifyBuild, type Built, type Measure, type Para } from "../src/documents/resumeLibrary.js";

/** A made-up resume in the shape of a two-page Word file: plain headings, bullets as list paragraphs. */
const lines: Array<[string, number]> = [
  ["Executive Summary", 0],
  ["Analytical chemist with a doctorate and years of hands-on method work across small molecules and peptides, with careful records.", 0],
  ["Education", 0],
  ["Ph.D. Chemistry, Example University", 0],
  ["Dissertation: A study of examples", 1],
  ["Experience", 0],
  ["Postdoctoral Scientist, Example Institute\tJan 2026-Present", 0],
  ["Designed compounds for light-triggered release", 1],
  ["Operated and troubleshot the group's instruments", 1],
  ["Presented results at group meetings", 1],
  ["", 0],
  ["Research Assistant, Example University\tAug 2020-Jun 2025", 0],
  ["Synthesized peptide conjugates", 1],
  ["Purified compounds by preparative HPLC", 1],
  ["", 0],
  ["Teaching Assistantships", 0],
  ["Chemistry 40B, Example University\tSpring 2021", 0],
  ["Publications", 0],
  ["Lovelace, A. A made-up paper. Example Journal. 2025.", 0],
  ["Skills", 0],
  ["", 1],
  ["Peptide Synthesis", 1],
  ["Preparative HPLC", 1],
  ["LC-MS | LC-MS/MS", 1],
  ["NMR Spectroscopy", 1],
  ["Python", 1],
  ["Data Analysis", 1],
  ["Cell Culture", 1],
  ["Machine Learning", 1],
  ["Impurity Profiling", 1],
];
const paras: Para[] = lines.map(([t, list], k) => ({ i: k + 1, t, list }));

describe("reading a resume's structure", () => {
  const s = parseStructure(paras);
  it("finds the summary, each job's bullets and the skills, and nothing else", () => {
    expect(s.summary?.i).toBe(2);
    expect(s.groups).toHaveLength(2);
    expect(s.groups[0]?.label).toBe("Postdoctoral Scientist, Example Institute | Jan 2026-Present");
    expect(s.groups[0]?.bullets.map((b) => b.i)).toEqual([8, 9, 10]);
    expect(s.groups[1]?.bullets.map((b) => b.i)).toEqual([13, 14]);
    expect(s.skills.map((p) => p.t)).toEqual(["Peptide Synthesis", "Preparative HPLC", "LC-MS | LC-MS/MS", "NMR Spectroscopy", "Python", "Data Analysis", "Cell Culture", "Machine Learning", "Impurity Profiling"]);
  });
  it("leaves out the education bullet, the publications and the teaching line", () => {
    const touched = new Set([s.summary?.i, ...s.groups.flatMap((g) => g.bullets.map((b) => b.i)), ...s.skills.map((p) => p.i)]);
    for (const i of [4, 5, 17, 19]) expect(touched.has(i)).toBe(false);
  });
  it("finds the role line under the name on a template that has one, and none on a template that does not", () => {
    expect(s.subtitle).toBeNull();
    const t: Para[] = [["EXAMPLE PERSON, PH.D.", 0], ["", 0], ["SCIENTIFIC PROJECT SPECIALIST | CENTRAL LAB & CLINICAL RESEARCH", 0], ["OBJECTIVE", 0], ["A chemist who turns complex requirements into precise steps for teams.", 0]].map(([text, list], k) => ({ i: k + 1, t: text as string, list: list as number }));
    expect(parseStructure(t).subtitle?.i).toBe(3);
  });
  it("reads a table-style resume whose headings are in capitals and whose skills are plain lines", () => {
    const t: Para[] = [
      ["OBJECTIVE", 0], ["A chemist who turns complex requirements into precise steps and reports them clearly to teams.", 0], ["", 0],
      ["EXPERIENCE", 0], ["POSTDOCTORAL SCIENTIST", 0], ["Example Institute | Feb 2026 - Present", 0], ["Ran a project with minimal supervision.", 1], ["Built a pandas pipeline.", 1],
      ["EDUCATION", 0], ["PH.D. CHEMISTRY", 0], ["SKILLS", 0], ["Attention to Detail", 0], ["Python (pandas)", 0], ["", 0], ["AFFILIATIONS & LEADERSHIP", 0], ["Founder, A Club", 0],
    ].map(([text, list], k) => ({ i: k + 1, t: text as string, list: list as number }));
    const r = parseStructure(t);
    expect(r.summary?.i).toBe(2);
    expect(r.groups[0]?.label).toBe("POSTDOCTORAL SCIENTIST | Example Institute | Feb 2026 - Present");
    expect(r.groups[0]?.bullets).toHaveLength(2);
    expect(r.skills.map((p) => p.t)).toEqual(["Attention to Detail", "Python (pandas)"]);
  });
});

describe("what a tailored resume may change", () => {
  const s = parseStructure(paras);
  const summary = "Analytical chemist with a doctorate and years of hands-on method work across small molecules, peptides and conjugates, with careful records.";
  it("accepts a new summary of about the same length, a reordering of the skills, and a choice of bullets", () => {
    const e = { summary, skills: ["Preparative HPLC", "LC-MS | LC-MS/MS", "Peptide Synthesis", "NMR Spectroscopy", "Python", "Data Analysis", "Impurity Profiling", "Machine Learning", "Cell Culture"], bullets: { "0": [1, 0], "1": [1] } };
    expect(checkEdits(s, e)).toEqual([]);
  });
  it("refuses a skill the file does not have, a bullet that is not there, and a job with no bullets", () => {
    expect(checkEdits(s, { skills: ["Peptide Synthesis", "Quantum Computing"] }).join(" ")).toMatch(/not a skill/);
    expect(checkEdits(s, { bullets: { "0": [5] } }).join(" ")).toMatch(/bullets 0 to 2/);
    expect(checkEdits(s, { bullets: { "1": [] } }).join(" ")).toMatch(/at least one/);
    expect(checkEdits(s, { bullets: { "7": [0] } }).join(" ")).toMatch(/no job number 7/);
  });
  it("keeps every skill so no column is left short, refuses a duplicate, and refuses a summary that is far too short or too long, or has a dash", () => {
    expect(checkEdits(s, { skills: ["Python"] }).join(" ")).toMatch(/keep all 9 skills/);
    expect(checkEdits(s, { skills: ["Python", "python"] }).join(" ")).toMatch(/twice/);
    expect(checkEdits(s, { summary: "Too short." }).join(" ")).toMatch(/characters/);
    expect(checkEdits(s, { summary: summary + " " + summary }).join(" ")).toMatch(/must fit the page/);
    expect(checkEdits(s, { summary: summary.replace("peptides", "peptides — and") }).join(" ")).toMatch(/dash/);
  });
});

describe("changing the role line", () => {
  const t: Para[] = [["EXAMPLE PERSON, PH.D.", 0], ["SCIENTIFIC PROJECT SPECIALIST | CENTRAL LAB & CLINICAL RESEARCH", 0], ["OBJECTIVE", 0], ["A chemist who turns complex requirements into precise steps for teams and reports.", 0]].map(([text, list], k) => ({ i: k + 1, t: text as string, list: list as number }));
  const s = parseStructure(t);
  it("accepts a role line in capitals with its bar, and writes it where the old one was", () => {
    const e = { subtitle: "LIFE SCIENCES SOLUTION CONSULTANT | SCIENTIFIC DATA & R&D" };
    expect(checkEdits(s, e)).toEqual([]);
    expect(buildOps(s, e)).toEqual([{ i: 2, op: "set", text: e.subtitle, was: "SCIENTIFIC PROJECT SPECIALIST | CENTRAL LAB & CLINICAL RESEARCH" }]);
  });
  it("refuses lower case, no bar, a dash, or a resume that has no role line", () => {
    expect(checkEdits(s, { subtitle: "Solution Consultant | Data" }).join(" ")).toMatch(/capitals/);
    expect(checkEdits(s, { subtitle: "LIFE SCIENCES SOLUTION CONSULTANT" }).join(" ")).toMatch(/ROLE \| AREA/);
    expect(checkEdits(s, { subtitle: "SOLUTION CONSULTANT \u2014 R&D | DATA" }).join(" ")).toMatch(/dash/);
    expect(checkEdits(parseStructure([["OBJECTIVE", 0], ["A chemist with a long enough summary line to count as one here.", 0]].map(([text, list], k) => ({ i: k + 1, t: text as string, list: list as number }))), { subtitle: "A | B CONSULTANT ROLE" }).join(" ")).toMatch(/no role line/);
  });
});

describe("the years a summary states", () => {
  it("are the profile's figure, in the same form, and nothing else is touched", () => {
    expect(fixYears("Analytical chemist with a Ph.D. and seven years of hands-on experience.", 8)).toBe("Analytical chemist with a Ph.D. and eight years of hands-on experience.");
    expect(fixYears("About 7 years of research.", 8)).toBe("About 8 years of research.");
    expect(fixYears("Eight years of research and a two-year fellowship.", 8)).toBe("Eight years of research and a two-year fellowship.");
    expect(fixYears("Led a team for 3 years.", 8)).toBe("Led a team for 3 years.");
    expect(fixYears("seven years", 2)).toBe("seven years");
  });
});

describe("the Word edits", () => {
  const s = parseStructure(paras);
  it("names only the paragraphs that change, and deletes the bullets and skills that are dropped", () => {
    const ops = buildOps(s, {
      summary: "Analytical chemist with a doctorate and years of hands-on method work across small molecules, peptides and conjugates, with careful records.",
      skills: ["Preparative HPLC", "Peptide Synthesis", "LC-MS | LC-MS/MS", "NMR Spectroscopy", "Python", "Data Analysis", "Cell Culture", "Machine Learning", "Impurity Profiling"],
      bullets: { "0": [2, 0], "1": [0, 1] },
    });
    expect(ops.find((o) => o.i === 2)).toMatchObject({ op: "set" });
    // Skills 1 and 2 swap places; the rest stay where they are.
    expect(ops.filter((o) => o.i >= 22 && o.i <= 30)).toEqual([
      { i: 22, op: "set", text: "Preparative HPLC", was: "Peptide Synthesis" },
      { i: 23, op: "set", text: "Peptide Synthesis", was: "Preparative HPLC" },
    ]);
    // Job 0 shows bullet 2 then bullet 0, and drops the third paragraph.
    expect(ops.filter((o) => o.i >= 8 && o.i <= 10)).toEqual([
      { i: 8, op: "set", text: "Presented results at group meetings", was: "Designed compounds for light-triggered release" },
      { i: 9, op: "set", text: "Designed compounds for light-triggered release", was: "Operated and troubleshot the group's instruments" },
      { i: 10, op: "delete", was: "Presented results at group meetings" },
    ]);
    // Job 1 is unchanged.
    expect(ops.some((o) => o.i === 13 || o.i === 14)).toBe(false);
  });
  it("makes no edit when nothing changes", () => {
    expect(buildOps(s, {})).toEqual([]);
    expect(buildOps(s, { summary: s.summary?.t ?? "", bullets: { "0": [0, 1, 2] } })).toEqual([]);
  });
});

describe("choosing the kind of resume", () => {
  it("takes JEV's answer, and falls back to the title for a rating that predates the question", () => {
    expect(resumeKindFor("analytical", "Scientist I")).toBe("analytical");
    expect(resumeKindFor(undefined, "Solution Consultant - R&D")).toBe("nonbench");
    expect(resumeKindFor(undefined, "Scientist II, Analytical Development")).toBe("analytical");
    expect(resumeKindFor(undefined, "Scientist I, Medicinal Chemistry")).toBe("synthetic");
    expect(resumeKindFor("bogus", "Scientist I, Medicinal Chemistry")).toBe("synthetic");
    // A title that says nothing is read through the posting's own words.
    const ai = "We build LLM benchmarks and model evaluations, red-team frontier models and study AI safety with machine learning.";
    expect(resumeKindFor(undefined, "Research Scientist / Research Engineer, Automated Safety", ai)).toBe("nonbench");
    expect(resumeKindFor(undefined, "Research Scientist, Discovery", "Run the synthesis and purification of compounds by chromatography and HPLC; reaction optimization.")).toBe("synthetic");
    expect(resumeKindFor(undefined, "Research Scientist, Discovery")).toBe("synthetic");
  });
});

describe("reading the writer's reply", () => {
  it("takes the JSON object out of surrounding words and a trailing comma", () => {
    expect(jsonIn('Here it is:\n{"summary": "x", "skills": ["a",],}\nDone.')).toEqual({ summary: "x", skills: ["a"] });
    expect(() => jsonIn("no object here")).toThrow();
  });
});

describe("keeping the candidate's layout", () => {
  const m = (over: Partial<Measure> = {}): Measure => ({
    pages: 2, shapes: 1, borders: 4, emptyBullets: 1,
    headings: [{ text: "experience", page: 1, nextPage: 1 }, { text: "education", page: 2, nextPage: 2 }, { text: "skills", page: 2, nextPage: 2 }],
    ...over,
  });
  const built = (after: Partial<Measure> = {}): Built => ({ before: m(), after: m(after) });

  it("passes a build that changed nothing but words", () => {
    expect(verifyBuild(built(), 2)).toEqual([]);
  });
  it("refuses a build that took a rule, a drawn line or a bullet's neighbour away, or left a bullet standing alone", () => {
    expect(verifyBuild(built({ borders: 3 }), 2).join(" ")).toMatch(/rules above or below paragraphs changed from 4 to 3/);
    expect(verifyBuild(built({ shapes: 0 }), 2).join(" ")).toMatch(/drawn shapes changed/);
    expect(verifyBuild(built({ emptyBullets: 2 }), 2).join(" ")).toMatch(/1 empty bullet/);
  });
  it("refuses a section that moved to a later page, and a heading alone at the foot of a page, but not one that is back where it began", () => {
    const later = verifyBuild(built({ headings: [{ text: "experience", page: 1, nextPage: 1 }, { text: "education", page: 3, nextPage: 3 }, { text: "skills", page: 3, nextPage: 3 }] }), 3);
    expect(later.join(" ")).toMatch(/"education" moved from page 2 to page 3/);
    const orphan = verifyBuild(built({ headings: [{ text: "experience", page: 1, nextPage: 1 }, { text: "education", page: 1, nextPage: 2 }, { text: "skills", page: 2, nextPage: 2 }] }), 2);
    expect(orphan.join(" ")).toMatch(/"education" is alone at the foot of page 1/);
    // A section pulled up to an earlier page is put back by the build, so what is measured is the page it began on.
    expect(verifyBuild(built(), 2)).toEqual([]);
  });
  it("fails when nothing was measured, instead of passing", () => {
    const empty = {} as unknown as Measure;
    expect(verifyBuild({ before: empty, after: empty }, 2)).toEqual(["the layout could not be measured"]);
    expect(verifyBuild({ before: m(), after: { ...m(), pages: Number.NaN } }, 2)).toEqual(["the layout could not be measured"]);
    expect(verifyBuild({ before: m(), after: { ...m(), pages: 0 } }, 2)).toEqual(["the layout could not be measured"]);
  });
  it("holds a resume to its page limit", () => {
    expect(verifyBuild(built({ pages: 3 }), 2).join(" ")).toMatch(/3 pages, over 2/);
    expect(verifyBuild({ before: m({ pages: 1, headings: [] }), after: m({ pages: 2, headings: [] }) }, 1).join(" ")).toMatch(/2 pages, over 1/);
  });
});
