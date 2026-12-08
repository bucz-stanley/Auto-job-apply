import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coverLetterText, displayName } from "../src/documents/render.js";
import { namedCopy } from "../src/documents/tailor.js";
import { ProfileSchema } from "../src/profile/schema.js";

const profile = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
const letter = { greeting: "Dear Hiring Team,", paragraphs: ["First paragraph of the letter, long enough.", "Second paragraph of the letter, long enough."], closing: "Sincerely," };

describe("namedCopy", () => {
  it("gives the form a copy named after the candidate, beside the original, made again when the original is newer", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "named-"));
    const file = path.join(dir, "resume.pdf");
    writeFileSync(file, "first");
    const out = namedCopy(file, { name: { first: "Ada", last: "Lovelace" } } as never, "Resume");
    expect(path.basename(out)).toBe("Ada_Lovelace_Resume.pdf");
    expect(readFileSync(out, "utf8")).toBe("first");
    writeFileSync(file, "second");
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(readFileSync(namedCopy(file, { name: { first: "Ada", last: "Lovelace" } } as never, "Resume"), "utf8")).toBe("second");
  });
});

describe("coverLetterText", () => {
  it("signs a letter typed into a text box with the candidate's name, as the PDF does", () => {
    const text = coverLetterText(letter, profile);
    expect(text.startsWith("Dear Hiring Team,\n\nFirst paragraph")).toBe(true);
    expect(text.endsWith(`Sincerely,\n${displayName(profile)}`)).toBe(true);
  });

  it("does not sign twice when the writer already put the name in the closing", () => {
    const named = { ...letter, closing: `Best regards, ${profile.name.first} ${profile.name.last}` };
    const text = coverLetterText(named, profile);
    expect(text.endsWith(`Best regards,\n${displayName(profile)}`)).toBe(true);
    expect(text.split(profile.name.last).length - 1).toBe(1);
  });

  it("ends at the closing when no profile is given", () => {
    expect(coverLetterText(letter).endsWith("Second paragraph of the letter, long enough.\n\nSincerely,")).toBe(true);
  });
});
