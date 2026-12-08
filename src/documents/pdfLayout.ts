/**
 * Where the text sits on each page of a PDF that Chrome printed: the highest and the lowest line of
 * text on every page, in points from the bottom edge. It is what the page-fit step measures, so a
 * resume is judged by the file a recruiter opens and not by a guess about the layout.
 *
 * Only what Chrome's printer writes is read: a page tree of plain objects, content streams that are
 * Flate-compressed or plain, and the text and transform operators. Anything else is skipped, and a
 * page whose text cannot be found has no lines (the fit then treats it as unmeasured).
 */
import { inflateSync } from "node:zlib";

/**
 * `marks` are the lines drawn in a marker colour: rgb(n, 2, 3) out of 255 marks section n (from 1).
 * A measuring print sets each section heading in its own marker colour, which looks black and moves
 * nothing, so the page can be read for where each section starts. A plain print has no marks.
 */
export type PageText = { width: number; height: number; top: number | null; bottom: number | null; glyphs: number; marks: Array<{ y: number; section: number }> };

/** The marker colour for section n (from 1), as CSS. */
export const markerColor = (n: number) => `rgb(${n}, 2, 3)`;
const markOf = (r: number, g: number, b: number): number | null => {
  const [R, G, B] = [r, g, b].map((v) => Math.round(v * 255));
  return G === 2 && B === 3 && (R ?? 0) >= 1 ? (R as number) : null;
};

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** a then b, in PDF's row-vector convention. */
const mul = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/** The objects of a PDF by number: the dictionary text, and the stream bytes when it has one. */
function objects(buf: Buffer): Map<number, { dict: string; stream: Buffer | null }> {
  const s = buf.toString("latin1");
  const out = new Map<number, { dict: string; stream: Buffer | null }>();
  const re = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    const body = s.slice(start, end);
    const at = body.search(/\bstream\r?\n/);
    let dict = body;
    let stream: Buffer | null = null;
    if (at >= 0) {
      dict = body.slice(0, at);
      const from = start + at + (body.slice(at).startsWith("stream\r\n") ? 8 : 7);
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      const stop = s.indexOf("endstream", from);
      const raw = buf.subarray(from, len ? from + Number(len[1]) : stop < 0 ? end : stop);
      try {
        stream = /\/FlateDecode/.test(dict) ? inflateSync(raw) : raw;
      } catch {
        stream = null;
      }
    }
    out.set(Number(m[1]), { dict, stream });
    re.lastIndex = end;
  }
  return out;
}

const refs = (text: string): number[] => [...text.matchAll(/(\d+)\s+0\s+R/g)].map((r) => Number(r[1]));

/** The page objects in reading order, from the root of the page tree down. */
function pageOrder(objs: Map<number, { dict: string }>): number[] {
  const root = [...objs.entries()].find(([, o]) => /\/Type\s*\/Catalog\b/.test(o.dict));
  const top = root ? /\/Pages\s+(\d+)\s+0\s+R/.exec(root[1].dict)?.[1] : undefined;
  const walk = (n: number, seen: Set<number>): number[] => {
    if (seen.has(n)) return [];
    seen.add(n);
    const o = objs.get(n);
    if (!o) return [];
    if (/\/Type\s*\/Page\b(?!s)/.test(o.dict)) return [n];
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict);
    return kids ? refs(kids[1] ?? "").flatMap((k) => walk(k, seen)) : [];
  };
  if (top) return walk(Number(top), new Set());
  // No catalog found: every page object, in the order written.
  return [...objs.entries()].filter(([, o]) => /\/Type\s*\/Page\b(?!s)/.test(o.dict)).map(([n]) => n);
}

/** The operands and operators of a content stream, enough to follow transforms and text positions. */
function* tokens(src: string): Generator<{ op: string; args: string[] }> {
  let args: string[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
    } else if (c === "%") {
      while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
    } else if (c === "(") {
      // A literal string, with nesting and escapes.
      let depth = 0;
      for (; i < n; i++) {
        const d = src[i];
        if (d === "\\") i++;
        else if (d === "(") depth++;
        else if (d === ")" && --depth === 0) break;
      }
      i++;
      args.push("()");
    } else if (c === "<" && src[i + 1] === "<") {
      // A dictionary operand (marked content): skipped whole.
      let depth = 0;
      for (; i < n; i++) {
        if (src[i] === "<" && src[i + 1] === "<") {
          depth++;
          i++;
        } else if (src[i] === ">" && src[i + 1] === ">") {
          depth--;
          i++;
          if (depth === 0) break;
        }
      }
      i++;
      args.push("<<>>");
    } else if (c === "<") {
      const close = src.indexOf(">", i);
      i = close < 0 ? n : close + 1;
      args.push("<>");
    } else if (c === "[") {
      // An array (TJ): its numbers do not move the line, so it is one operand.
      let depth = 0;
      for (; i < n; i++) {
        const d = src[i];
        if (d === "(") {
          let p = 0;
          for (; i < n; i++) {
            if (src[i] === "\\") i++;
            else if (src[i] === "(") p++;
            else if (src[i] === ")" && --p === 0) break;
          }
        } else if (d === "[") depth++;
        else if (d === "]" && --depth === 0) break;
      }
      i++;
      args.push("[]");
    } else if (c === "/") {
      let j = i + 1;
      while (j < n && !/[\s/[\]<>()%{}]/.test(src[j] as string)) j++;
      args.push(src.slice(i, j));
      i = j;
    } else {
      let j = i;
      while (j < n && !/[\s/[\]<>()%{}]/.test(src[j] as string)) j++;
      if (j === i) j++;
      const word = src.slice(i, j);
      i = j;
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) args.push(word);
      else {
        yield { op: word, args };
        args = [];
      }
    }
  }
}

type Drawn = { y: number; mark: number | null };

/** Where text was drawn in one content stream, as user-space y values (points from the bottom), with its marker when it has one. */
function textHeights(content: string, xobjects: Map<string, string> = new Map()): Drawn[] {
  const ys: Drawn[] = [];
  let ctm: Matrix = IDENTITY;
  let mark: number | null = null;
  const stack: Array<{ ctm: Matrix; mark: number | null }> = [];
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  let leading = 0;
  const num = (a: string[], k: number) => Number(a[a.length - k]);
  const draw = () => ys.push({ y: mul(tm, ctm)[5], mark });
  for (const { op, args } of tokens(content)) {
    switch (op) {
      case "q":
        stack.push({ ctm, mark });
        break;
      case "Q": {
        const s = stack.pop();
        ctm = s?.ctm ?? IDENTITY;
        mark = s?.mark ?? null;
        break;
      }
      case "rg":
      case "sc":
      case "scn":
        mark = args.length >= 3 ? markOf(num(args, 3), num(args, 2), num(args, 1)) : null;
        break;
      case "g":
      case "k":
        mark = null;
        break;
      case "cm":
        if (args.length >= 6) ctm = mul([num(args, 6), num(args, 5), num(args, 4), num(args, 3), num(args, 2), num(args, 1)], ctm);
        break;
      case "BT":
        tm = IDENTITY;
        tlm = IDENTITY;
        break;
      case "Tm":
        if (args.length >= 6) tm = tlm = [num(args, 6), num(args, 5), num(args, 4), num(args, 3), num(args, 2), num(args, 1)];
        break;
      case "Td":
      case "TD":
        if (args.length >= 2) {
          if (op === "TD") leading = -num(args, 1);
          tm = tlm = mul([1, 0, 0, 1, num(args, 2), num(args, 1)], tlm);
        }
        break;
      case "TL":
        if (args.length >= 1) leading = num(args, 1);
        break;
      case "T*":
        tm = tlm = mul([1, 0, 0, 1, 0, -leading], tlm);
        break;
      case "Tj":
      case "TJ":
        draw();
        break;
      case "'":
      case '"':
        tm = tlm = mul([1, 0, 0, 1, 0, -leading], tlm);
        draw();
        break;
      case "Do": {
        // A form object drawn on the page: its text counts where the page put it.
        const name = args[args.length - 1] ?? "";
        const inner = xobjects.get(name);
        if (inner) for (const d of textHeights(inner)) ys.push({ y: mul([1, 0, 0, 1, 0, d.y], ctm)[5], mark: d.mark });
        break;
      }
      default:
        break;
    }
  }
  return ys.filter((d) => Number.isFinite(d.y));
}

/** The pages of a PDF with the top and bottom line of text on each. */
export function pdfLayout(pdf: Buffer): PageText[] {
  const objs = objects(pdf);
  const order = pageOrder(objs);
  return order.map((n) => {
    const page = objs.get(n);
    const dict = page?.dict ?? "";
    const box = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(dict);
    const width = box ? Number(box[3]) - Number(box[1]) : 612;
    const height = box ? Number(box[4]) - Number(box[2]) : 792;
    const contents = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/.exec(dict);
    const xobjects = new Map<string, string>();
    for (const x of dict.matchAll(/\/(\w+)\s+(\d+)\s+0\s+R/g)) {
      const o = objs.get(Number(x[2]));
      if (o?.stream && /\/Subtype\s*\/Form\b/.test(o.dict)) xobjects.set(`/${x[1]}`, o.stream.toString("latin1"));
    }
    const ys = contents ? refs(contents[1] ?? "").flatMap((c) => textHeights(objs.get(c)?.stream?.toString("latin1") ?? "", xobjects)) : [];
    const inside = ys.filter((d) => d.y >= -1 && d.y <= height + 1);
    const at = inside.map((d) => d.y);
    const marks = inside.filter((d) => d.mark !== null).map((d) => ({ y: d.y, section: d.mark as number }));
    return { width, height, top: at.length ? Math.max(...at) : null, bottom: at.length ? Math.min(...at) : null, glyphs: inside.length, marks };
  });
}

/**
 * Where the sections fall, from a print whose headings carry marker colours: whether any page after
 * the first begins partway through a section, and how many sections start on page one. A page
 * begins with a section when its topmost line is a heading.
 */
export function sectionBreaks(pages: PageText[], tolerancePt = 1): { split: boolean; page1Sections: number } {
  const split = pages.slice(1).some((p) => {
    if (p.top === null) return false;
    const highest = p.marks.length ? Math.max(...p.marks.map((m) => m.y)) : -Infinity;
    return highest < p.top - tolerancePt;
  });
  const page1Sections = new Set((pages[0]?.marks ?? []).map((m) => m.section)).size;
  return { split, page1Sections };
}

/**
 * How full each page is: the share of the printable height, from the top margin down to the lowest
 * line of text. A page with no text is 0. `descentPt` counts the part of the last line below its baseline.
 */
export function pageFill(pages: PageText[], marginPt: number, descentPt = 3): number[] {
  return pages.map((p) => {
    if (p.bottom === null) return 0;
    const printable = p.height - 2 * marginPt;
    const used = p.height - marginPt - p.bottom + descentPt;
    return Math.max(0, Math.min(1, used / printable));
  });
}
