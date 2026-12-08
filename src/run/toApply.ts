/**
 * applications/to-apply.csv and to-apply.xlsx: every job that waits for the person to send it, in
 * one sheet, each with its link, its posting date and what is left to do. The workbook colours each
 * row by the posting's age (green new, red old) so the jobs to send first stand out. It is a view,
 * not a record: it is written whole from the queue (and the person's leads) after every search,
 * every apply run and every `byhand` run, so it never disagrees with them. Sending a job and marking
 * it applied takes it off.
 *
 * Three kinds of row:
 *   finish the form   the tool filled the form and stopped on one thing only the person can answer
 *   send by hand      a board the tool cannot send; a packet (resume, cover letter, answer sheet) when one is on file
 *   lead              a job from the person's own leads (applications/leads.md), looked up by hand
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PATHS, TO_APPLY } from "../config.js";
import type { QueueEntry } from "../jobs/queue.js";
import { documentsDir } from "../documents/tailor.js";
import { appliedRecords, loadRows, toCsv } from "../log/csv.js";
import { loadQueue } from "../jobs/queue.js";
import { writeAtomic } from "../util/store.js";
import { xlsx, type Cell } from "../util/xlsx.js";
import { byHandCandidates } from "./byhand.js";

export const TO_APPLY_COLUMNS = ["step", "days_old", "posted_on", "fit_score", "company", "role", "location", "job_link", "what_to_do", "your_files", "board", "job_id"] as const;
const COL = Object.fromEntries(TO_APPLY_COLUMNS.map((c, i) => [c, i])) as Record<(typeof TO_APPLY_COLUMNS)[number], number>;

const WAITING: readonly string[] = ["needs_review", "awaiting_user_action"];

const board = (ats: string) => ({ smartrecruiters: "SmartRecruiters", workday: "Workday", icims: "iCIMS", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby" })[ats] ?? ats;

/** Whole days from a posting date (YYYY-MM-DD...) to now, or "" when there is no date. */
export function daysOld(postedAt: string | null | undefined, now = new Date()): number | "" {
  if (!postedAt) return "";
  const t = Date.parse(postedAt.slice(0, 10));
  if (!Number.isFinite(t)) return "";
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}

/** The colour for a posting this many days old: green, through yellow at midDays, to red at oldDays. Six hex digits. */
export function ageColor(days: number, tint = 0): string {
  const { fresh, mid, old } = TO_APPLY.colors;
  const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((x, i) => x + ((b[i] as number) - x) * t);
  const rgb = days <= TO_APPLY.midDays ? mix(fresh, mid, days / TO_APPLY.midDays) : mix(mid, old, Math.min(1, (days - TO_APPLY.midDays) / (TO_APPLY.oldDays - TO_APPLY.midDays)));
  return rgb
    .map((x) => Math.round(x + (255 - x) * tint))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** The leads table in applications/leads.md: rows marked "Worth a try", with the link taken out of its Markdown. */
export function leadsRows(text: string): string[][] {
  const out: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 7 || !/^worth a try$/i.test(cells[1] ?? "")) continue;
    const link = /\((https?:[^)\s]+)\)/.exec(cells[5] ?? "")?.[1] ?? "";
    const row = TO_APPLY_COLUMNS.map(() => "");
    row[COL.step] = "lead";
    row[COL.company] = cells[2] ?? "";
    row[COL.role] = cells[3] ?? "";
    row[COL.location] = cells[4] ?? "";
    row[COL.job_link] = link;
    row[COL.what_to_do] = `Your own lead, looked up online: ${cells[6] ?? ""}`;
    out.push(row);
  }
  return out;
}

/** Every row of the sheet, the header first. Within each step, newest posting first, then best fit. */
export function toApplyRows(entries: readonly QueueEntry[], applied: ReadonlyArray<{ company: string; role: string }>, leads = "", hasPacket: (e: QueueEntry) => string | null = packetOf, now = new Date()): string[][] {
  const row = (step: string, e: QueueEntry, todo: string): string[] => {
    const r = TO_APPLY_COLUMNS.map(() => "");
    const d = daysOld(e.job.postedAt, now);
    r[COL.step] = step;
    r[COL.days_old] = d === "" ? "" : String(d);
    r[COL.posted_on] = e.job.postedAt?.slice(0, 10) ?? "";
    r[COL.fit_score] = e.fit ? e.fit.score.toFixed(2) : "";
    r[COL.company] = e.job.company;
    r[COL.role] = e.job.title;
    r[COL.location] = e.job.locations.join("; ");
    r[COL.job_link] = e.job.url;
    r[COL.what_to_do] = todo;
    r[COL.your_files] = hasPacket(e) ?? "";
    r[COL.board] = board(e.job.ats);
    r[COL.job_id] = e.job.id;
    return r;
  };
  const order = (a: QueueEntry, b: QueueEntry) => {
    const da = daysOld(a.job.postedAt, now);
    const db = daysOld(b.job.postedAt, now);
    const na = da === "" ? Infinity : da;
    const nb = db === "" ? Infinity : db;
    return na - nb || (b.fit?.score ?? 0) - (a.fit?.score ?? 0);
  };
  const rows: string[][] = [[...TO_APPLY_COLUMNS]];
  const finish = entries.filter((e) => WAITING.includes(e.status) && !/^applied by hand/i.test(e.statusReason ?? "")).sort(order);
  for (const e of finish) {
    rows.push(row("finish the form", e, `The tool filled this form and stopped on: ${(e.statusReason ?? "a question only you can answer").replace(/\s+/g, " ").slice(0, 300)}. Answer that, submit, then: npx jev mark ${e.job.id} --status applied`));
  }
  for (const e of [...byHandCandidates(entries, applied)].sort(order)) {
    const todo = hasPacket(e)
      ? `Open the link, make an account or sign in, upload resume.pdf and cover.pdf from your_files, answer from answer_sheet.md there. Then: npx jev mark ${e.job.id} --status applied`
      : "No resume and cover letter yet: run npx jev byhand to write them.";
    rows.push(row("send by hand", e, todo));
  }
  rows.push(...leadsRows(leads));
  return rows;
}

/** The sheet as workbook cells: the header in bold, each row tinted by its posting's age, the link clickable. */
export function toApplyCells(rows: string[][]): Cell[][] {
  return rows.map((r, i) => {
    if (i === 0) return r.map((v) => ({ v, bold: true }));
    const days = r[COL.days_old] === "" ? null : Number(r[COL.days_old]);
    const tint = days === null ? undefined : ageColor(days, TO_APPLY.rowTint);
    const strong = days === null ? undefined : ageColor(days);
    return r.map((v, c): Cell => {
      const cell: Cell = { v: c === COL.days_old && v !== "" ? Number(v) : c === COL.fit_score && v !== "" ? Number(v) : v };
      const fill = c === COL.days_old ? strong : tint;
      if (fill) cell.fill = fill;
      if (c === COL.job_link && v) {
        cell.link = v;
        cell.v = "Open posting";
      }
      if (c === COL.what_to_do || c === COL.role) cell.wrap = true;
      return cell;
    });
  });
}

/** The job's folder when its documents are on file (a resume, and for a by-hand job an answer sheet). */
function packetOf(e: QueueEntry): string | null {
  const dir = documentsDir(e);
  return existsSync(path.join(dir, "resume.pdf")) ? dir : null;
}

/** Writes applications/to-apply.csv and to-apply.xlsx from the queue as it is now. Returns the number of jobs. */
export function writeToApply(file = PATHS.toApply, book = PATHS.toApplyXlsx): number {
  const rows = toApplyRows(loadQueue().entries, appliedRecords(loadRows()).map((r) => ({ company: r.company, role: r.role })), existsSync(PATHS.leads) ? readFileSync(PATHS.leads, "utf8") : "");
  // The BOM lets Excel read names like Schrödinger correctly.
  writeAtomic(file, `﻿${toCsv(rows)}`);
  writeAtomic(book, xlsx(toApplyCells(rows), { name: "To apply", widths: [...TO_APPLY.widths], freezeHeader: true, filter: true }));
  return rows.length - 1;
}
