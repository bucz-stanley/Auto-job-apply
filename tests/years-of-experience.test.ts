import { describe, expect, it } from "vitest";
import { yearsOfExperience } from "../src/profile/fieldKeys.js";
import { loadProfile, type Profile } from "../src/profile/schema.js";

const example = loadProfile("data/profile.example.json");
const role = (start: string, end: string, current = false): Profile["experience"][number] => ({
  company: "Example Corp", title: "Role", location: "Anywhere", start, end, current, bullets: [],
});
const withRoles = (roles: Profile["experience"]): Profile => ({ ...example, experience: roles });
const now = new Date("2026-11-15T12:00:00Z");

describe("yearsOfExperience", () => {
  it("counts one role by its months, rounded down", () => {
    expect(yearsOfExperience(withRoles([role("2020-01", "2023-01")]), now)).toBe(3);
    expect(yearsOfExperience(withRoles([role("2020-01", "2022-12")]), now)).toBe(2);
  });
  it("counts a month once when roles overlap", () => {
    // Two years of one role, and a second role entirely inside it, is still two years.
    expect(yearsOfExperience(withRoles([role("2020-01", "2022-01"), role("2020-06", "2021-06")]), now)).toBe(2);
    // Four roles that all cover the same three years do not add up to twelve.
    const same = Array.from({ length: 4 }, () => role("2020-01", "2023-01"));
    expect(yearsOfExperience(withRoles(same), now)).toBe(3);
  });
  it("adds roles that follow one another, and counts a gap as nothing", () => {
    expect(yearsOfExperience(withRoles([role("2018-01", "2020-01"), role("2020-01", "2022-01")]), now)).toBe(4);
    expect(yearsOfExperience(withRoles([role("2018-01", "2019-01"), role("2021-01", "2022-01")]), now)).toBe(2);
  });
  it("counts a role that overlaps the end of another only for its new months, in any order", () => {
    expect(yearsOfExperience(withRoles([role("2022-01", "2025-01"), role("2020-01", "2023-01")]), now)).toBe(5);
  });
  it("runs a current role to today", () => {
    expect(yearsOfExperience(withRoles([role("2024-11", "present", true)]), now)).toBe(2);
  });
  it("is zero with no roles", () => {
    expect(yearsOfExperience(withRoles([]), now)).toBe(0);
  });
});
