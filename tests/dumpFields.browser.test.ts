/**
 * The form dump, run in a real Chrome against a page drawn the way Workday draws its questions:
 * each answer is a button that opens a list, and several questions share one wrapper. Skipped where
 * Chrome is not installed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Page, sleep, type Target } from "../src/browser/cdp.js";
import { dump } from "../src/browser/session.js";
import { BROWSER, childEnv } from "../src/config.js";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

const question = (id: string, label: string) => `
  <div data-automation-id="formField-${id}" class="questionField">
    <label for="${id}">${label}<abbr>*</abbr></label>
    <button id="${id}" type="button" aria-haspopup="listbox" aria-required="true">Select One</button>
  </div>`;

// Four consent questions in one wrapper, as on the page that held the form back.
const PAGE = `<!doctype html><html><body><form>
  <div class="questionGroup" role="group">
    ${question("consent-auto", "Automated Processing. Do you consent to the employer using automated technologies to assess your application?")}
    ${question("consent-email", "I consent to receive email messages")}
    ${question("consent-text", "I consent to receive text messages")}
    ${question("consent-whatsapp", "I consent to receive WhatsApp messages")}
  </div>
  <div class="question" role="group">
    <label>Are you 18 or older?</label>
    <button type="button">Yes</button><button type="button">No</button>
  </div>
</form></body></html>`;

describe.skipIf(!existsSync(BROWSER.chromePath))("the form dump in a real browser", () => {
  let chrome: ChildProcess;
  let port = 0;
  let profile = "";

  beforeAll(async () => {
    port = await freePort();
    profile = mkdtempSync(path.join(tmpdir(), "jev-chrome-"));
    chrome = spawn(BROWSER.chromePath, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", env: childEnv() });
    for (let i = 0; i < 80; i++) {
      if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) return;
      await sleep(250);
    }
    throw new Error("headless Chrome did not start");
  }, 30_000);

  afterAll(async () => {
    chrome?.kill();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  it("reads dropdowns drawn as buttons once, and not their wrapper as a button group", async () => {
    const context = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as Target;
    const page = await Page.attach(context);
    await page.navigate(`data:text/html,${encodeURIComponent(PAGE)}`);
    await sleep(300);
    const d = await dump(page);
    const dropdowns = d.fields.filter((f) => f.kind === "combobox");
    expect(dropdowns).toHaveLength(4);
    // No question made of the dropdowns' "Select One" buttons.
    expect(d.fields.some((f) => f.options.some((o) => o.label === "Select One"))).toBe(false);
    // A real group of plain buttons is still read.
    expect(d.fields.find((f) => f.buttonGroup)?.options.map((o) => o.label)).toEqual(["Yes", "No"]);
  }, 30_000);
});
