/**
 * SmartRecruiters' public posting API (no key). One posting by its link: the way to apply to a job
 * a person found on a SmartRecruiters board, or on a company's own careers page that sends its
 * Apply button there. The form itself is at jobs.smartrecruiters.com/oneclick-ui.
 */
import { z } from "zod";
import { DISCOVER } from "../../config.js";
import { getJson, HttpError } from "../../util/http.js";
import { jobId, type Job } from "../../jobs/normalize.js";
import { gateFor } from "./workday.js";

const SR_API = "https://api.smartrecruiters.com";

const Section = z.object({ title: z.string().optional(), text: z.string().optional() }).optional();
const Posting = z.object({
  id: z.string(),
  uuid: z.string(),
  name: z.string(),
  refNumber: z.string().optional(),
  releasedDate: z.string().optional(),
  company: z.object({ name: z.string(), identifier: z.string() }),
  location: z.object({ fullLocation: z.string().optional(), city: z.string().optional(), region: z.string().optional(), country: z.string().optional() }).optional(),
  industry: z.object({ label: z.string().optional() }).optional(),
  department: z.object({ label: z.string().optional() }).optional(),
  jobAd: z.object({ sections: z.object({ companyDescription: Section, jobDescription: Section, qualifications: Section, additionalInformation: Section }).partial() }).optional(),
});

/** A SmartRecruiters link names a company and a posting: the form's own link carries the posting's uuid, the public page its number. */
export function smartrecruitersRef(url: string): { company: string; posting: string } | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (!(u.hostname === "jobs.smartrecruiters.com" || u.hostname.endsWith(".smartrecruiters.com"))) return null;
  const form = /\/oneclick-ui\/company\/([^/]+)\/publication\/([0-9a-f-]{36})/i.exec(u.pathname);
  if (form) return { company: decodeURIComponent(form[1] as string), posting: (form[2] as string).toLowerCase() };
  const page = /^\/([^/]+)\/(\d{6,})/.exec(u.pathname);
  if (page) return { company: decodeURIComponent(page[1] as string), posting: page[2] as string };
  return null;
}

/** The link of the apply form for a posting. It opens without the session parameters a careers page adds. */
export const smartrecruitersFormUrl = (company: string, uuid: string): string => `https://jobs.smartrecruiters.com/oneclick-ui/company/${encodeURIComponent(company)}/publication/${uuid}?dcr_ci=${encodeURIComponent(company)}`;

const plain = (html: string) =>
  html
    .replace(/&#xa0;|&nbsp;/gi, " ")
    .replace(/<\/(p|li|div|h\d|br)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

const ListReply = z.object({
  totalFound: z.number().default(0),
  content: z
    .array(
      z.object({
        id: z.string(),
        uuid: z.string(),
        name: z.string(),
        releasedDate: z.string().optional(),
        company: z.object({ identifier: z.string(), name: z.string() }),
        location: z.object({ fullLocation: z.string().optional(), city: z.string().optional(), region: z.string().optional(), country: z.string().optional(), remote: z.boolean().optional() }).optional(),
        typeOfEmployment: z.object({ label: z.string().optional() }).optional(),
        function: z.object({ label: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

/** A company on SmartRecruiters, by the identifier in its links (jobs.smartrecruiters.com/IDENTIFIER/...). */
export type SmartRecruitersBoard = { company: string; name: string };

/**
 * One company's postings that match any of the search terms, from the public list API. Requests to
 * the API take turns, `gapMs` apart, and a company that asks for fewer requests is left alone for the
 * run. The posting text is not in the list: `describe` reads it later for the jobs that pass the filters.
 */
export async function fetchSmartRecruitersBoard(board: SmartRecruitersBoard, opts: { terms?: readonly string[]; now?: Date; cacheMs?: number; gapMs?: number } = {}): Promise<Job[]> {
  const terms = opts.terms ?? DISCOVER.smartrecruiters.searchTerms;
  const S = DISCOVER.smartrecruiters;
  const gate = gateFor(SR_API, opts.gapMs ?? S.gapMs);
  const seen = new Map<string, Job>();
  for (const term of terms) {
    for (let page = 0; page < S.maxPagesPerTerm; page++) {
      const offset = page * S.pageSize;
      const url = `${SR_API}/v1/companies/${encodeURIComponent(board.company)}/postings?q=${encodeURIComponent(term)}&limit=${S.pageSize}&offset=${offset}`;
      let reply: z.infer<typeof ListReply>;
      try {
        reply = ListReply.parse(await getJson(url, { cacheMs: opts.cacheMs ?? 20 * 60_000, gate }));
      } catch (e) {
        if (e instanceof HttpError && e.status === 429) return [...seen.values()];
        throw e;
      }
      for (const p of reply.content) {
        const formUrl = smartrecruitersFormUrl(p.company.identifier, p.uuid);
        const id = jobId(formUrl);
        if (seen.has(id)) continue;
        const where = p.location?.fullLocation ?? [p.location?.city, p.location?.region, p.location?.country].filter(Boolean).join(", ");
        seen.set(id, {
          id,
          source: `smartrecruiters:${p.company.identifier}`,
          company: board.name || p.company.name,
          title: p.name.trim(),
          url: formUrl,
          ats: "smartrecruiters",
          locations: [where, p.location?.remote ? "Remote" : ""].filter(Boolean),
          postedAt: p.releasedDate ? p.releasedDate.slice(0, 10) : null,
          terms: [],
          sponsorship: "unknown",
          degrees: [],
          category: p.function?.label ?? null,
        });
      }
      if (offset + S.pageSize >= reply.totalFound || reply.content.length < S.pageSize) break;
    }
  }
  return [...seen.values()];
}

/** The posting behind a SmartRecruiters link, or null when the board does not have it. */
export async function fetchSmartRecruitersPosting(url: string): Promise<Job | null> {
  const ref = smartrecruitersRef(url);
  if (!ref) return null;
  let raw: unknown;
  try {
    raw = await getJson(`${SR_API}/v1/companies/${encodeURIComponent(ref.company)}/postings/${encodeURIComponent(ref.posting)}`, { cacheMs: 20 * 60_000 });
  } catch {
    return null;
  }
  const p = Posting.safeParse(raw);
  if (!p.success) return null;
  const j = p.data;
  const sections = j.jobAd?.sections ?? {};
  const description = [sections.companyDescription, sections.jobDescription, sections.qualifications, sections.additionalInformation]
    .map((s) => (s?.text ? `${s.title ?? ""}\n${plain(s.text)}`.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
  const formUrl = smartrecruitersFormUrl(j.company.identifier, j.uuid);
  return {
    id: jobId(formUrl),
    source: `smartrecruiters:${j.company.identifier}`,
    company: j.company.name,
    title: j.name.trim(),
    url: formUrl,
    ats: "smartrecruiters",
    locations: [j.location?.fullLocation ?? [j.location?.city, j.location?.region, j.location?.country].filter(Boolean).join(", ")].filter(Boolean),
    postedAt: j.releasedDate ? j.releasedDate.slice(0, 10) : null,
    terms: [],
    sponsorship: "unknown",
    degrees: [],
    category: j.department?.label ?? j.industry?.label ?? null,
    description,
    descriptionSource: description ? "api" : "none",
  };
}
