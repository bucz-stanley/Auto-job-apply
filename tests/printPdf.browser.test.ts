/**
 * Printing a PDF through a real headless Chrome. Each print has its own Chrome profile, so prints
 * one right after another, or at the same time, never find the profile held by the last one, and
 * none is left behind. Skipped where Chrome is not installed.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, utimesSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const tmp = await vi.hoisted(async () => {
  const os = await import("node:os");
  const fs = await import("node:fs");
  const p = await import("node:path");
  return fs.mkdtempSync(p.join(os.tmpdir(), "jev-print-"));
});

vi.mock("../src/config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/config.js")>();
  return { ...real, PATHS: { ...real.PATHS, runs: path.join(tmp, "runs") } };
});

const { BROWSER } = await import("../src/config.js");
const { printPdf } = await import("../src/documents/render.js");

const page = (n: number) => `<!doctype html><html><body><h1>Made-up page ${n}</h1><p>Nothing about anyone.</p></body></html>`;
const profilesLeft = () => (existsSync(path.join(tmp, "runs")) ? readdirSync(path.join(tmp, "runs")).filter((d) => d.startsWith("print-")) : []);
/** The profiles once their background removal has had its chance: Chrome's helpers may hold one for seconds on a busy machine. */
async function profilesLeftAfterCleanup(keep: string[] = []): Promise<string[]> {
  for (let i = 0; i < 40; i++) {
    if (profilesLeft().every((d) => keep.includes(d))) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return profilesLeft();
}

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!existsSync(BROWSER.chromePath))("printing a PDF in a real Chrome", () => {
  it("prints one right after another without the next finding the profile in use", async () => {
    for (let i = 0; i < 4; i++) expect(await printPdf(page(i), path.join(tmp, `back-to-back-${i}.pdf`))).toBe(1);
    expect(await profilesLeftAfterCleanup()).toEqual([]);
  }, 120_000);

  it("prints two at the same time", async () => {
    const pages = await Promise.all([1, 2].map((i) => printPdf(page(i), path.join(tmp, `together-${i}.pdf`))));
    expect(pages).toEqual([1, 1]);
    expect(await profilesLeftAfterCleanup()).toEqual([]);
  }, 120_000);

  it("clears a profile an earlier print left behind once it is old, and leaves a fresh one alone", async () => {
    const old = path.join(tmp, "runs", "print-left-behind");
    const fresh = path.join(tmp, "runs", "print-in-use");
    mkdirSync(old, { recursive: true });
    mkdirSync(fresh, { recursive: true });
    const longAgo = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(old, longAgo, longAgo);
    await printPdf(page(9), path.join(tmp, "sweep.pdf"));
    expect(await profilesLeftAfterCleanup(["print-in-use"])).toEqual(["print-in-use"]);
  }, 60_000);
});
