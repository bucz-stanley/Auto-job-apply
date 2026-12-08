/**
 * Pure-code filters that run before JEV so the model never sees a job we
 * would refuse anyway. Each returns a reason string or null. The reasons
 * end up in the CSV so a skipped job is explainable.
 */
import { DISCOVER } from "../config.js";
import { ageDays, type Job } from "./normalize.js";
import { isWalled } from "./walled.js";

const NON_SOFTWARE_TITLE =
  /\b(hardware|mechanical|electrical|civil|chemical|aerospace|manufacturing|industrial|process|structural|rf|asic|fpga|pcb|silicon|analog|mixed[- ]signal|product manager|program manager|project manager|technical program|product design|ux|ui designer|graphic|marketing|sales|recruit|finance intern|accounting|legal|hr |human resources|supply chain|operations analyst|business analyst|data scientist|data science|data analyst|quant|trading|research scientist|phd|postdoc|technician|physical|optics|photonics|materials|biomed|clinical|nurse|teacher)\b/i;

/** A title that matches NON_SOFTWARE_TITLE is rescued when it also says one of these. */
const SOFTWARE_TITLE = /software|developer|programm|full[- ]stack|backend|frontend|front[- ]end|back[- ]end|\bswe\b|web engineer|mobile engineer|platform engineer/i;

/** A title a science search keeps: chemistry, laboratory and scientific data roles, and the non-bench roles that need a scientist. */
const SCIENCE_TITLE =
  /chemist|chemistry|analytical|synthetic|synthesis|medicinal|process development|cmc\b|scientist|research associate|research specialist|r&d|lc-?ms|hplc|mass spec|spectroscop|\bnmr\b|cheminformatic|computational|bioinformatic|machine learning|qsar|formulation|characteri[sz]ation|method development|peptide|conjugat|organic|photochem|drug discovery|biochem|pharmaceutical|applications? (scientist|specialist|engineer)|field application|technical (support|specialist|consultant)|solutions? (consultant|scientist|engineer)|scientific (data|curat|content|writ|communicat|consult|support|project)|curator|laboratory (specialist|analyst|scientist)|lab (specialist|analyst)|project design|quality control|\bqc (chemist|scientist|analyst)|technical writer|research analyst|data curation|postdoc|post-doc|medical (writer|writing|communicat|science liaison|affairs|information)|science (writer|writing|communicat|editor|policy|liaison)|scientific (editor|strategy|affairs|advis|liaison)|medical editor|regulatory writ|content (scientist|specialist|strategist|developer)|editor\b|(business|corporate) development|strategy (analyst|associate|consultant)|(associate|life sciences?|scientific|technical|r&d|healthcare) consultant|consultant|technology (transfer|licensing|scout)|licensing (associate|analyst)|patent (agent|analyst|scientist)|technical (specialist|advisor|account)|(product|program|project) (specialist|associate|analyst)|customer (success|scientist)|investment (analyst|associate)|(market|competitive|industry|equity) (research|intelligence|analyst)|life sciences? (analyst|associate)|science policy|policy (analyst|fellow)|fellow\b|technical sales|sales (scientist|specialist)|bd associate|scientific (associate )?account|pre-?sales|forward deployed (scientist|strategist)|implementation (scientist|consultant|specialist|associate|manager)|scientific implementation|deployment (scientist|strategist)|product (manager|owner|specialist|marketing)|associate product|data scien|scientific data|informatics|applied (ai|scientist)|ai (solutions|scientist)|research data|search (and|&) evaluation|scouting|alliance (manager|associate)|regulatory (affairs|scientist|specialist|associate)|project manager|program (manager|coordinator)/i;

/**
 * A title a science search drops even when it looks scientific: students and leadership roles. A
 * postdoctoral title is not dropped here, since a postdoc at a drug maker can be wanted and one at a
 * university cannot. The rating tells them apart (`is_academic_post`).
 */
const SCIENCE_EXCLUDED_TITLE =
  /\b(intern|internship|co[- ]?op|apprentice|director|vp|vice president|head of|principal|chief|president)\b|\bai (trainer|tutor|expert|data|evaluator|rater)|\b(llm|ai|model|rlhf)\b.*\b(trainer|trainee|annotator|rater|evaluator|grader|contributor)|data (annotat|label)|annotator|domain expert|subject[- ]matter expert|knowledge expert|expert contributor|prompt (writer|engineer)/i;

/** True when a title looks like a chemistry or closely related science role worth rating. */
export function isScienceTitle(title: string): boolean {
  return SCIENCE_TITLE.test(title) && !SCIENCE_EXCLUDED_TITLE.test(title);
}

const FRENCH_TITLE = /\b(stagiaire|développeur|developpeur|ingénieur|ingenieur|stage\b|alternance|poste)\b/i;

const US_STATE = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;
const US_CITY = /united states|\bUSA?\b|\bSF\b|\bNYC\b|\bLA\b|new york|san francisco|south san francisco|seattle|austin|boston|chicago|los angeles|bay area|palo alto|menlo park|mountain view|sunnyvale|san jose|redwood city|san mateo|santa clara|cupertino|oakland|berkeley|denver|atlanta|dallas|houston|miami|washington|arlington|bellevue|redmond|kirkland|portland|phoenix|philadelphia|pittsburgh|detroit|minneapolis|salt lake|las vegas|san diego|irvine|raleigh|durham|charlotte|nashville|columbus|cambridge, ma|jersey city|brooklyn|manhattan/i;
const CA_PROVINCE = /\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b|\bCanada\b|Toronto|Vancouver|Montreal|Montréal|Calgary|Edmonton|Ottawa|Waterloo|Kitchener|Victoria|Winnipeg|Halifax|Québec|Quebec|Mississauga|Burnaby|Markham/i;

export type LocationTier = "vancouver" | "canada" | "remote" | "us" | "international" | "unclear";

/** The country a posting's locations name, when one of them does: "San Francisco, Remote" is the United States, "KOHO (CAN), Remote" is Canada. */
export function countryOfLocations(locations: string[]): "Canada" | "United States" | null {
  const all = locations.join(" | ");
  if (CA_PROVINCE.test(all) || /\bCAN\b/.test(all)) return "Canada";
  if (US_STATE.test(all) || US_CITY.test(all)) return "United States";
  return null;
}

/** A country outside North America named as the last part of a location ("Westport, MO, Ireland"), which outranks a state code that happens to match. */
const FOREIGN_COUNTRY = /^(ireland|united kingdom|uk|england|scotland|wales|germany|france|switzerland|netherlands|belgium|spain|italy|portugal|denmark|sweden|norway|finland|austria|poland|czechia|czech republic|hungary|india|china|japan|korea|south korea|singapore|taiwan|australia|new zealand|israel|brazil|mexico|argentina|chile|south africa)$/i;

const EUROPE =
  /\b(ireland|united kingdom|uk|england|scotland|wales|germany|deutschland|france|switzerland|schweiz|suisse|netherlands|the netherlands|belgium|spain|italy|portugal|denmark|sweden|norway|finland|austria|poland|czechia|czech republic|hungary|luxembourg|greece|romania|estonia|latvia|lithuania|slovenia|slovakia|croatia|iceland|europe|emea|london|cambridge, uk|oxford|manchester|edinburgh|glasgow|dublin|cork|paris|lyon|marseille|toulouse|grenoble|strasbourg|berlin|munich|münchen|hamburg|frankfurt|heidelberg|cologne|köln|darmstadt|mainz|basel|zurich|zürich|geneva|genève|lausanne|amsterdam|leiden|utrecht|eindhoven|rotterdam|brussels|antwerp|ghent|leuven|madrid|barcelona|milan|milano|rome|lisbon|porto|copenhagen|stockholm|gothenburg|oslo|helsinki|vienna|wien|warsaw|krakow|kraków|prague|budapest)\b/i;

/** True when every placed location of a posting is in Europe (a bare "Remote" is set aside). */
export function inEurope(locations: string[]): boolean {
  const placed = locations.filter((l) => !/^\s*remote\s*$/i.test(l) && l.trim());
  return placed.length > 0 && placed.every((l) => EUROPE.test(l));
}

export function locationTier(locations: string[]): LocationTier {
  const all = locations.join(" | ");
  if (/vancouver|burnaby|richmond, bc|surrey, bc/i.test(all)) return "vancouver";
  if (CA_PROVINCE.test(all)) return "canada";
  const placed = locations.filter((l) => !/^\s*remote\s*$/i.test(l) && l.trim());
  if (placed.length && placed.every((l) => FOREIGN_COUNTRY.test((l.split(",").pop() ?? "").trim()))) return "international";
  if (/remote/i.test(all) && !/remote.*(us|united states|usa)\b/i.test(all)) return "remote";
  if (US_STATE.test(all) || US_CITY.test(all)) return "us";
  if (/remote/i.test(all)) return "remote";
  if (all.trim() === "") return "unclear";
  return "international";
}

/** us: the candidate's standing in the United States. A candidate who may work there without sponsorship, now and later, is not ruled out by "no sponsorship". */
export function preFilter(
  job: Job,
  now = new Date(),
  walled: (url: string) => boolean = isWalled,
  us: { authorized: boolean; citizen: boolean } = { authorized: false, citizen: false },
  maxAgeDays: number = DISCOVER.maxAgeDays,
  /** True for a job on an account board where the person has an account, or let the tool make one. */
  mayApplyWithAccount: (url: string) => boolean = () => false,
  /** "science" keeps chemistry and science roles and does not turn down an advanced degree. */
  focus: "software" | "science" = "software",
  /** True for the by-hand track: the board's own limits (an account, a form the tool cannot read) are set aside, every other rule holds. */
  ignoreAccess = false,
): string | null {
  if (!ignoreAccess) {
    if (job.ats === "workday" && !mayApplyWithAccount(job.url)) return "workday (needs an account per company)";
    if (job.ats === "taleo" || job.ats === "oracle" || job.ats === "successfactors" || job.ats === "icims" || job.ats === "amazon") {
      return `${job.ats} (needs an account)`;
    }
    if (walled(job.url)) return "careers site needs an account";
    if ((DISCOVER.unreadableAts as readonly string[]).includes(job.ats)) return `${job.ats} (its form cannot be read yet)`;
  }
  const age = ageDays(job, now);
  if (age !== null && age > maxAgeDays) return `posted ${age} days ago`;
  if (focus === "science") {
    if (!isScienceTitle(job.title)) return "title is not a chemistry or science role";
  } else if (NON_SOFTWARE_TITLE.test(job.title) && !SOFTWARE_TITLE.test(job.title)) {
    return "title is not a software role";
  }
  if (FRENCH_TITLE.test(job.title)) return "non-English posting";
  if (focus !== "science" && job.degrees.length && !job.degrees.some((d) => /bachelor|associate|bootcamp|certificate/i.test(d))) {
    return "advanced degree required";
  }
  const tier = locationTier(job.locations);
  if (tier === "us" && job.sponsorship === "none" && !us.authorized) return "US role, no sponsorship";
  if (tier === "us" && job.sponsorship === "citizenship" && !us.citizen) return "US citizenship required";
  if (/\bunpaid\b|volunteer/i.test(job.title)) return "unpaid";
  return null;
}
