/**
 * Fitting a resume to an exact number of pages. Content comes in levels (level 0 is the least the
 * resume says, each level adds the next most relevant thing) and spacing in a few fixed densities
 * (0 is the loosest). The fitter measures real renders, through a measurer it is given:
 *
 * - for each density, the most content that stays within the target pages (a binary search, since
 *   more content never takes fewer pages);
 * - of those, the one whose content is worth most once each step of tighter spacing is charged for,
 *   so a little of the least relevant content gives way to air before the type gets dense;
 * - for two pages, page one must be full: a tighter density pulls the next lines up when it is not.
 *
 * Type never shrinks below the densities' floor, and nothing is cut inside a bullet. When the target
 * cannot be met it fails closed: a two-page request with about one page of content is fitted to one
 * full page, and a one-page request that cannot fit even its least content is fitted to two pages
 * rather than cramped. The result says whether the target was met and, when not, why.
 */
import { DOCUMENTS } from "../config.js";

/**
 * What a print measured. `split` is true when a later page begins partway through a section (a
 * section started on one page runs onto the next). `page1Sections` is how many sections sit wholly
 * on page one. Both are known only when the measurer can tell; a measurer that cannot leaves them out.
 */
export type Measure = { pages: number; fill: number[]; split?: boolean; page1Sections?: number };
/** Extra air for page one: `frac` of the printable height, spread over the gaps of its first `sections` sections. */
export type Stretch = { frac: number; sections: number };
export type Measurer = (level: number, density: number, stretch?: Stretch) => Promise<Measure>;
export type FitLimits = {
  firstPageMin: number;
  lastPageMin: number;
  onePageMin: number;
  maxRenders: number;
  densityStepWorth: number;
  /** Two pages: how many content steps below the most that fits are tried, when whole sections leave page one short. */
  backoffLevels?: number;
  /** Two pages: a layout with page one at least this full may have its gap spread over page one's spacing. */
  stretchFrom?: number;
  /** How full page one is aimed to be after spreading. */
  stretchAim?: number;
  /** Set on the one fallback fit, so a fallback never falls back again. */
  noFallback?: boolean;
};

export type FitResult = {
  target: 1 | 2;
  level: number;
  density: number;
  /** The air added to page one, when any. */
  stretch: Stretch | null;
  measure: Measure;
  /** True when the page count is the target and the fill rules hold. */
  exact: boolean;
  note: string;
  renders: number;
};

const pct = (n: number | undefined) => `${Math.round((n ?? 0) * 100)}%`;

/** Whether a measured layout is the one asked for. */
export function acceptable(m: Measure, target: 1 | 2, limits: FitLimits = DOCUMENTS.recruiter.fit): boolean {
  if (m.pages !== target || m.fill.length !== target || m.fill.some((f) => !Number.isFinite(f))) return false;
  if (target === 1) return (m.fill[0] ?? 0) >= limits.onePageMin;
  // A section that starts on page one finishes there: page two begins with a section of its own.
  if (m.split) return false;
  return (m.fill[0] ?? 0) >= limits.firstPageMin && (m.fill[1] ?? 0) >= limits.lastPageMin;
}

/**
 * @param value what the content at a level is worth, in the units `densityStepWorth` is charged in
 *   (the steps' own worths summed, so dropping a minor line costs little and a strong bullet a lot).
 */
export async function fitPages(target: 1 | 2, maxLevel: number, densities: number, measure: Measurer, limits: FitLimits = DOCUMENTS.recruiter.fit, value: (level: number) => number = (l) => l): Promise<FitResult> {
  const cache = new Map<string, Measure>();
  let renders = 0;
  const m = async (level: number, density: number, stretch?: Stretch): Promise<Measure> => {
    const key = `${level}:${density}${stretch ? `:${stretch.frac.toFixed(4)}:${stretch.sections}` : ""}`;
    const have = cache.get(key);
    if (have) return have;
    renders++;
    const got = await measure(level, density, stretch);
    cache.set(key, got);
    return got;
  };
  const budgetLeft = () => renders < limits.maxRenders;
  const compact = densities - 1;
  const done = (level: number, density: number, got: Measure, note = "", stretch: Stretch | null = null): FitResult => ({ target, level, density, stretch, measure: got, exact: acceptable(got, target, limits), note, renders });
  const instead = async (other: 1 | 2, note: string): Promise<FitResult> => {
    const r = await fitPages(other, maxLevel, densities, measure, { ...limits, noFallback: true, maxRenders: Math.max(6, limits.maxRenders - renders) }, value);
    return { ...r, target, exact: false, renders: renders + r.renders, note: r.note ? `${note}. ${r.note}` : note };
  };

  // The least content at the tightest spacing: if even that runs over, the target cannot be met.
  const least = await m(0, compact);
  if (least.pages > target) {
    if (target === 1 && !limits.noFallback) return instead(2, `the least this resume can say runs to ${least.pages} pages at the tightest spacing, so it is printed on two rather than cramped onto one`);
    return done(0, compact, least, `the least this resume can say runs to ${least.pages} pages at the tightest spacing`);
  }

  // For each density, loosest first, the most content that stays within the target.
  type Option = { level: number; density: number; got: Measure };
  const options: Option[] = [];
  let floor = 0;
  for (let d = 0; d <= compact && budgetLeft(); d++) {
    if ((await m(floor, d)).pages > target) continue;
    let lo = floor;
    let hi = maxLevel;
    if ((await m(hi, d)).pages <= target) lo = hi;
    else {
      hi -= 1;
      while (lo < hi && budgetLeft()) {
        const mid = Math.ceil((lo + hi) / 2);
        if ((await m(mid, d)).pages <= target) lo = mid;
        else hi = mid - 1;
      }
    }
    options.push({ level: lo, density: d, got: cache.get(`${lo}:${d}`) as Measure });
    // A tighter density fits at least as much; once everything fits, tighter spacing gains nothing.
    floor = lo;
    if (lo === maxLevel) break;
  }

  // Two pages with page one short of full: a tighter density pulls the next lines up onto it.
  if (target === 2) {
    for (const o of [...options]) {
      if (o.got.pages !== 2 || acceptable(o.got, 2, limits)) continue;
      for (let d = o.density + 1; d <= compact && budgetLeft(); d++) {
        const got = await m(o.level, d);
        if (acceptable(got, 2, limits)) {
          options.push({ level: o.level, density: d, got });
          break;
        }
      }
    }
  }

  const worth = (o: Option) => value(o.level) + (compact - o.density) * limits.densityStepWorth;
  let best = options.filter((o) => acceptable(o.got, target, limits)).sort((a, b) => worth(b) - worth(a))[0];
  if (best) return done(best.level, best.density, best.got);

  if (target === 2) {
    // Sections are kept whole, so the next one may jump to page two and leave a gap on page one, or a
    // long one may run across. A little less content can let the next section fit on page one, or end
    // the long one on it: the few steps below the most that fits are tried at each density.
    const back = limits.backoffLevels ?? 0;
    for (const o of [...options]) {
      if (o.got.pages !== 2 && !o.got.split) continue;
      for (let l = o.level - 1; l >= Math.max(0, o.level - back) && budgetLeft(); l--) {
        const got = await m(l, o.density);
        if (got.pages > 2) continue;
        options.push({ level: l, density: o.density, got });
        if (acceptable(got, 2, limits)) break;
      }
    }
    best = options.filter((o) => acceptable(o.got, 2, limits)).sort((a, b) => worth(b) - worth(a))[0];
    if (best) return done(best.level, best.density, best.got);

    // Still a gap at the foot of page one: it is spread over page one's own spacing, so the page ends
    // full with whole sections. Only a gap small enough to spread without looking loose is tried.
    const from = limits.stretchFrom ?? 1;
    const aim = limits.stretchAim ?? limits.firstPageMin;
    const near = options
      .filter((o) => o.got.pages === 2 && !o.got.split && (o.got.page1Sections ?? 0) > 0 && (o.got.fill[1] ?? 0) >= limits.lastPageMin && (o.got.fill[0] ?? 0) >= from && (o.got.fill[0] ?? 0) < limits.firstPageMin)
      .sort((a, b) => worth(b) - worth(a))
      .slice(0, 3);
    for (const o of near) {
      if (!budgetLeft()) break;
      const stretch: Stretch = { frac: aim - (o.got.fill[0] ?? 0), sections: o.got.page1Sections ?? 0 };
      const got = await m(o.level, o.density, stretch);
      if (acceptable(got, 2, limits)) return done(o.level, o.density, got, "", stretch);
    }
  }

  if (target === 2) {
    const twoAny = options.filter((o) => o.got.pages === 2);
    const two = twoAny.filter((o) => !o.got.split);
    // About one page of content, or a second page that would hold a line or two: one full page reads better.
    if (!twoAny.length && !limits.noFallback) return instead(1, "the profile holds about one page for this job, so it is printed on one full page instead of two");
    if (two.length && two.every((o) => (o.got.fill[0] ?? 0) >= limits.firstPageMin) && !limits.noFallback) return instead(1, `the second page would hold only ${pct(two[0]?.got.fill[1])}, so the resume is printed on one full page instead`);
    // Whole sections first: a layout that splits a section is taken only when every two-page layout does.
    const pool = two.length ? two : twoAny.length ? twoAny : options;
    const f = pool.sort((a, b) => (b.got.fill[0] ?? 0) - (a.got.fill[0] ?? 0) || worth(b) - worth(a))[0];
    if (!f) return done(0, compact, least, "no layout could be measured");
    return done(
      f.level,
      f.density,
      f.got,
      f.got.pages !== 2 ? `the content comes to ${f.got.pages} page(s)` : f.got.split ? "a section runs from page one onto page two at every layout tried" : (f.got.fill[0] ?? 0) < limits.firstPageMin ? `page one is ${pct(f.got.fill[0])} full at best with whole sections` : `the second page holds only ${pct(f.got.fill[1])}`,
    );
  }
  const f = options.sort((a, b) => worth(b) - worth(a))[0];
  if (!f) return done(0, compact, least, "no layout could be measured");
  return done(f.level, f.density, f.got, `everything this job warrants fills ${pct(f.got.fill[0])} of one page`);
}
