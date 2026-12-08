import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { TO_APPLY } from "../src/config.js";
import type { QueueEntry } from "../src/jobs/queue.js";
import { ageColor, daysOld, leadsRows, TO_APPLY_COLUMNS, toApplyCells, toApplyRows } from "../src/run/toApply.js";
import { colName, xlsx } from "../src/util/xlsx.js";

const NOW = new Date("2026-11-20T12:00:00Z");
const col = (name: (typeof TO_APPLY_COLUMNS)[number]) => TO_APPLY_COLUMNS.indexOf(name);

const entry = (id: string, status: string, statusReason: string | null, score: number, decision = "apply", postedAt = "2026-11-10"): QueueEntry =>
  ({
    job: { id, source: "t", company: "Acme", title: `Scientist ${id}`, url: `https://example.com/${id}`, ats: "smartrecruiters", locations: ["Boston, MA"], postedAt, terms: [], sponsorship: "unknown", degrees: [], category: null },
    fit: { score, decision, skipReason: null, reasons: [], components: {}, locationTier: "us", answers: {} },
    preFilterReason: null,
    status,
    statusReason,
    attempts: 0,
    discoveredAt: "",
    updatedAt: "",
    appliedAt: null,
    notes: null,
    waitingFor: null,
    answers: [],
    replies: [],
    response: null,
  }) as unknown as QueueEntry;

describe("the to-apply sheet", () => {
  it("lists forms to finish, then by-hand jobs newest first, each with its link, age and the step that records it", () => {
    const rows = toApplyRows(
      [
        entry("f1", "needs_review", "unsure: State", 0.5),
        entry("h1", "skipped", "by hand: workday needs an account", 0.9, "apply", "2026-10-01"),
        entry("h2", "skipped", "by hand: workday needs an account", 0.4, "apply", "2026-11-18"),
        entry("low", "skipped", "by hand: workday needs an account", 0.2, "below_threshold"),
        entry("done", "applied", null, 0.9),
        entry("old", "needs_review", "applied by hand: SmartRecruiters human check", 0.6),
      ],
      [],
      "",
      (e) => (e.job.id === "h2" ? "/docs/h2" : null),
      NOW,
    );
    expect(rows[0]).toEqual([...TO_APPLY_COLUMNS]);
    expect(rows.slice(1).map((r) => r[col("job_id")])).toEqual(["f1", "h2", "h1"]);
    const h2 = rows[2] as string[];
    expect(h2[col("step")]).toBe("send by hand");
    expect(h2[col("days_old")]).toBe("2");
    expect(h2[col("posted_on")]).toBe("2026-11-18");
    expect(h2[col("job_link")]).toBe("https://example.com/h2");
    expect(h2[col("your_files")]).toBe("/docs/h2");
    expect(h2[col("what_to_do")]).toContain("npx jev mark h2 --status applied");
    expect((rows[3] as string[])[col("what_to_do")]).toMatch(/npx jev byhand/);
    expect((rows[1] as string[])[col("what_to_do")]).toContain("unsure: State");
  });

  it("takes the person's leads marked worth a try, with the link out of its Markdown", () => {
    const md = [
      "| Fit | Company | Role | Where | Link | Notes |",
      "|---|---|---|---|---|---|",
      "| Worth a try | Example Co | Analyst | Cleveland, OH | [posting](https://example.com/p1) | Business role. |",
      "| Left out | Other Co | Tech | Denver | [x](https://example.com/p2) | No. |",
    ].join("\n");
    const got = leadsRows(md);
    expect(got).toHaveLength(1);
    expect(got[0]?.[col("company")]).toBe("Example Co");
    expect(got[0]?.[col("job_link")]).toBe("https://example.com/p1");
  });

  it("colours by age: green when new, yellow at the middle, red when old, and never past red", () => {
    const hex = (rgb: readonly number[]) => rgb.map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
    expect(ageColor(0)).toBe(hex(TO_APPLY.colors.fresh));
    expect(ageColor(TO_APPLY.midDays)).toBe(hex(TO_APPLY.colors.mid));
    expect(ageColor(TO_APPLY.oldDays)).toBe(hex(TO_APPLY.colors.old));
    expect(ageColor(TO_APPLY.oldDays + 100)).toBe(hex(TO_APPLY.colors.old));
    // A tint is the same colour moved toward white.
    expect(ageColor(0, 1)).toBe("FFFFFF");
    expect(daysOld("2026-11-13", NOW)).toBe(7);
    expect(daysOld(null, NOW)).toBe("");
  });

  it("makes workbook cells: a bold header, the full colour on days_old, a tint elsewhere, a clickable link", () => {
    const rows = toApplyRows([entry("h", "skipped", "by hand: x", 0.5, "apply", "2026-11-20")], [], "", () => null, NOW);
    const cells = toApplyCells(rows);
    expect(cells[0]?.[0]?.bold).toBe(true);
    const r = cells[1] ?? [];
    expect(r[col("days_old")]?.fill).toBe(ageColor(0));
    expect(r[col("company")]?.fill).toBe(ageColor(0, TO_APPLY.rowTint));
    expect(r[col("job_link")]?.link).toBe("https://example.com/h");
  });
});

describe("the workbook writer", () => {
  /** The files in a stored or deflated zip, by name. */
  const unzip = (buf: Buffer): Map<string, string> => {
    const out = new Map<string, string>();
    let at = 0;
    while (buf.readUInt32LE(at) === 0x04034b50) {
      const method = buf.readUInt16LE(at + 8);
      const size = buf.readUInt32LE(at + 18);
      const nameLen = buf.readUInt16LE(at + 26);
      const extra = buf.readUInt16LE(at + 28);
      const name = buf.subarray(at + 30, at + 30 + nameLen).toString("utf8");
      const data = buf.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
      out.set(name, (method === 8 ? inflateRawSync(data) : data).toString("utf8"));
      at += 30 + nameLen + extra + size;
    }
    return out;
  };

  it("writes a valid package with the sheet, the styles and a link formula", () => {
    const book = xlsx(
      [
        [{ v: "name", bold: true }, { v: "link", bold: true }],
        [{ v: "Schrödinger & <Co>", fill: "63BE7B" }, { v: "Open posting", link: "https://example.com/a" }],
      ],
      { widths: [20, 12], freezeHeader: true, filter: true },
    );
    const files = unzip(book);
    expect([...files.keys()].sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]);
    const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain("Schrödinger &amp; &lt;Co&gt;");
    expect(sheet).toContain('HYPERLINK("https://example.com/a","Open posting")');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<autoFilter ref="A1:B2"/>');
    expect(files.get("xl/styles.xml")).toContain('rgb="FF63BE7B"');
  });

  it("names columns past Z", () => {
    expect([colName(0), colName(25), colName(26), colName(27), colName(701)]).toEqual(["A", "Z", "AA", "AB", "ZZ"]);
  });
});
