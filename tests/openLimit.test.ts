/** The limit on forms left open in the window: past it, a run opens no further form. */
import { describe, expect, it } from "vitest";
import { overOpenLimit } from "../src/browser/session.js";

describe("the limit on open forms", () => {
  it("lets a form open while the window holds fewer than the limit", () => {
    expect(overOpenLimit(["a", "b"], "c", 3)).toBe(false);
  });

  it("holds a new form once the window holds the limit", () => {
    expect(overOpenLimit(["a", "b", "c"], "d", 3)).toBe(true);
    expect(overOpenLimit(["a", "b", "c", "d"], "e", 3)).toBe(true);
  });

  it("never holds a job whose own form is already open, since filling it again opens nothing new", () => {
    expect(overOpenLimit(["a", "b", "c"], "b", 3)).toBe(false);
  });

  it("holds nothing when the limit is 0", () => {
    expect(overOpenLimit(["a", "b", "c", "d", "e"], "f", 0)).toBe(false);
  });
});
