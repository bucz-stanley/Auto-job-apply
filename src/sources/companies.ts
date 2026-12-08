/**
 * Company boards worth polling directly. Seeded from every Greenhouse,
 * Lever and Ashby URL the list sources mention (those companies are hiring
 * early-career now), plus a hand-kept list of boards that post Canadian and
 * remote early-career software roles. Polling the board catches postings the
 * lists have not picked up yet, which is where the freshest ones are.
 */
import { greenhouseSlug } from "./ats/greenhouse.js";
import { leverSlug } from "./ats/lever.js";
import { ashbySlug } from "./ats/ashby.js";
import type { Job } from "../jobs/normalize.js";
import type { WorkdayBoard } from "./ats/workday.js";
import type { SmartRecruitersBoard } from "./ats/smartrecruiters.js";

export type Board = { ats: "greenhouse" | "lever" | "ashby"; slug: string; company: string };

/** Boards polled on every discover run regardless of what the lists mention. */
export const SEED_BOARDS: Board[] = [
  { ats: "greenhouse", slug: "stripe", company: "Stripe" },
  { ats: "greenhouse", slug: "doordashcanada", company: "DoorDash" },
  { ats: "greenhouse", slug: "doordashusa", company: "DoorDash" },
  { ats: "greenhouse", slug: "databricks", company: "Databricks" },
  { ats: "greenhouse", slug: "figma", company: "Figma" },
  { ats: "greenhouse", slug: "notion", company: "Notion" },
  { ats: "greenhouse", slug: "cloudflare", company: "Cloudflare" },
  { ats: "greenhouse", slug: "coinbase", company: "Coinbase" },
  { ats: "greenhouse", slug: "lyft", company: "Lyft" },
  { ats: "greenhouse", slug: "roblox", company: "Roblox" },
  { ats: "greenhouse", slug: "samsara", company: "Samsara" },
  { ats: "greenhouse", slug: "anthropic", company: "Anthropic" },
  { ats: "greenhouse", slug: "hudsonrivertrading", company: "Hudson River Trading" },
  { ats: "greenhouse", slug: "affirm", company: "Affirm" },
  { ats: "greenhouse", slug: "faire", company: "Faire" },
  { ats: "greenhouse", slug: "duolingo", company: "Duolingo" },
  { ats: "greenhouse", slug: "shopify", company: "Shopify" },
  { ats: "greenhouse", slug: "hopper", company: "Hopper" },
  { ats: "greenhouse", slug: "clio", company: "Clio" },
  { ats: "greenhouse", slug: "benchsci", company: "BenchSci" },
  { ats: "greenhouse", slug: "ada", company: "Ada" },
  { ats: "greenhouse", slug: "pinterest", company: "Pinterest" },
  { ats: "greenhouse", slug: "reddit", company: "Reddit" },
  { ats: "greenhouse", slug: "dropbox", company: "Dropbox" },
  { ats: "greenhouse", slug: "asana", company: "Asana" },
  { ats: "greenhouse", slug: "twilio", company: "Twilio" },
  { ats: "greenhouse", slug: "datadog", company: "Datadog" },
  { ats: "greenhouse", slug: "mongodb", company: "MongoDB" },
  { ats: "greenhouse", slug: "elastic", company: "Elastic" },
  { ats: "greenhouse", slug: "gitlab", company: "GitLab" },
  { ats: "greenhouse", slug: "hashicorp", company: "HashiCorp" },
  { ats: "greenhouse", slug: "1password", company: "1Password" },
  { ats: "greenhouse", slug: "wealthsimple", company: "Wealthsimple" },
  { ats: "greenhouse", slug: "neo", company: "Neo Financial" },
  { ats: "greenhouse", slug: "instacart", company: "Instacart" },
  { ats: "greenhouse", slug: "airbnb", company: "Airbnb" },
  { ats: "lever", slug: "plaid", company: "Plaid" },
  { ats: "lever", slug: "mistral", company: "Mistral AI" },
  { ats: "lever", slug: "palantir", company: "Palantir" },
  { ats: "lever", slug: "kraken", company: "Kraken" },
  { ats: "lever", slug: "zoox", company: "Zoox" },
  { ats: "lever", slug: "ledn", company: "Ledn" },
  { ats: "ashby", slug: "cohere", company: "Cohere" },
  { ats: "ashby", slug: "wealthsimple", company: "Wealthsimple" },
  { ats: "ashby", slug: "1password", company: "1Password" },
  { ats: "ashby", slug: "zip", company: "Zip" },
  { ats: "ashby", slug: "elevenlabs", company: "ElevenLabs" },
  { ats: "ashby", slug: "replit", company: "Replit" },
  { ats: "ashby", slug: "ramp", company: "Ramp" },
  { ats: "ashby", slug: "linear", company: "Linear" },
  { ats: "ashby", slug: "vercel", company: "Vercel" },
  { ats: "ashby", slug: "supabase", company: "Supabase" },
  { ats: "ashby", slug: "openai", company: "OpenAI" },
  { ats: "ashby", slug: "perplexity", company: "Perplexity" },
  { ats: "ashby", slug: "cursor", company: "Cursor" },
  { ats: "ashby", slug: "deel", company: "Deel" },
  { ats: "ashby", slug: "mercury", company: "Mercury" },
  { ats: "ashby", slug: "float", company: "Float" },
  { ats: "ashby", slug: "shakudo", company: "Shakudo" },
  { ats: "ashby", slug: "superhuman", company: "Superhuman" },
  { ats: "ashby", slug: "Superhuman%20Platform%20Inc", company: "Superhuman" },
  // Companies with offices in Vancouver, or elsewhere in Western Canada, whose postings the lists often miss.
  { ats: "greenhouse", slug: "hootsuite", company: "Hootsuite" },
  { ats: "greenhouse", slug: "later", company: "Later" },
  { ats: "greenhouse", slug: "abcellera", company: "AbCellera" },
  { ats: "greenhouse", slug: "aspectbiosystems", company: "Aspect Biosystems" },
  { ats: "greenhouse", slug: "layerzerolabs", company: "LayerZero Labs" },
  { ats: "greenhouse", slug: "brex", company: "Brex" },
  { ats: "greenhouse", slug: "7shifts", company: "7shifts" },
  { ats: "lever", slug: "kabam", company: "Kabam" },
  { ats: "lever", slug: "apryse", company: "Apryse" },
  { ats: "lever", slug: "blackbirdinteractive", company: "Blackbird Interactive" },
  { ats: "ashby", slug: "klue", company: "Klue" },
  { ats: "ashby", slug: "trulioo", company: "Trulioo" },
  { ats: "ashby", slug: "spare", company: "Spare" },
  { ats: "ashby", slug: "neofinancial", company: "Neo Financial" },
  { ats: "ashby", slug: "jobber", company: "Jobber" },
  { ats: "ashby", slug: "lightspeedhq", company: "Lightspeed" },
];

/**
 * Boards a science search polls: drug makers, biotech, laboratory software, and the companies that
 * hire chemistry experts to evaluate AI models. Each slug was checked to exist. A company on
 * Workday or another account-only system is not here, since those need an account per company.
 */
export const SCIENCE_BOARDS: Board[] = [
  { ats: "greenhouse", slug: "recursionpharmaceuticals", company: "Recursion" },
  { ats: "greenhouse", slug: "ginkgobioworks", company: "Ginkgo Bioworks" },
  { ats: "greenhouse", slug: "natera", company: "Natera" },
  { ats: "greenhouse", slug: "revolutionmedicines", company: "Revolution Medicines" },
  { ats: "greenhouse", slug: "generatebiomedicines", company: "Generate Biomedicines" },
  { ats: "greenhouse", slug: "twistbioscience", company: "Twist Bioscience" },
  { ats: "greenhouse", slug: "dotmatics", company: "Dotmatics" },
  { ats: "greenhouse", slug: "adaptivebiotechnologies", company: "Adaptive Biotechnologies" },
  { ats: "greenhouse", slug: "abcellera", company: "AbCellera" },
  { ats: "greenhouse", slug: "aspectbiosystems", company: "Aspect Biosystems" },
  { ats: "greenhouse", slug: "bridgebio", company: "BridgeBio" },
  { ats: "greenhouse", slug: "amylyx", company: "Amylyx" },
  { ats: "greenhouse", slug: "kodiak", company: "Kodiak Sciences" },
  { ats: "greenhouse", slug: "eikontherapeutics", company: "Eikon Therapeutics" },
  { ats: "greenhouse", slug: "profluent", company: "Profluent" },
  { ats: "greenhouse", slug: "primemedicine", company: "Prime Medicine" },
  { ats: "greenhouse", slug: "verve", company: "Verve Therapeutics" },
  { ats: "greenhouse", slug: "stoketherapeutics", company: "Stoke Therapeutics" },
  { ats: "greenhouse", slug: "olema", company: "Olema Oncology" },
  { ats: "greenhouse", slug: "praxis", company: "Praxis Precision Medicines" },
  { ats: "greenhouse", slug: "protagonist", company: "Protagonist Therapeutics" },
  { ats: "greenhouse", slug: "erasca", company: "Erasca" },
  { ats: "greenhouse", slug: "septerna", company: "Septerna" },
  { ats: "greenhouse", slug: "nuvalent", company: "Nuvalent" },
  { ats: "greenhouse", slug: "arvinas", company: "Arvinas" },
  { ats: "greenhouse", slug: "caribou", company: "Caribou Biosciences" },
  { ats: "greenhouse", slug: "altoslabs", company: "Altos Labs" },
  { ats: "greenhouse", slug: "arcinstitute", company: "Arc Institute" },
  { ats: "greenhouse", slug: "vaxcyte", company: "Vaxcyte" },
  { ats: "greenhouse", slug: "lilasciences", company: "Lila Sciences" },
  { ats: "greenhouse", slug: "relaytherapeutics", company: "Relay Therapeutics" },
  { ats: "greenhouse", slug: "isomorphiclabs", company: "Isomorphic Labs" },
  { ats: "greenhouse", slug: "snorkelai", company: "Snorkel AI" },
  { ats: "greenhouse", slug: "scaleai", company: "Scale AI" },
  { ats: "greenhouse", slug: "invisibletech", company: "Invisible Technologies" },
  { ats: "greenhouse", slug: "labelbox", company: "Labelbox" },
  { ats: "greenhouse", slug: "turing", company: "Turing" },
  { ats: "ashby", slug: "mercor", company: "Mercor" },
  { ats: "ashby", slug: "benchling", company: "Benchling" },
  { ats: "ashby", slug: "insitro", company: "insitro" },
  { ats: "ashby", slug: "absci", company: "Absci" },
  { ats: "ashby", slug: "alector", company: "Alector" },
  { ats: "ashby", slug: "fulcrum", company: "Fulcrum Therapeutics" },
  // Pliant Therapeutics moved to Greenhouse; the Ashby board "pliant" is another company.
  { ats: "greenhouse", slug: "plianttherapeuticsinc", company: "Pliant Therapeutics" },
  { ats: "ashby", slug: "replimune", company: "Replimune" },
  { ats: "ashby", slug: "xenon", company: "Xenon Pharmaceuticals" },
  { ats: "greenhouse", slug: "schrdinger", company: "Schrödinger" },
  { ats: "greenhouse", slug: "certifiedgroup", company: "Certified Group" },
  { ats: "greenhouse", slug: "generalproximity", company: "General Proximity" },
  // Medical communications and medical affairs: science writing and liaison roles for a Ph.D.
  { ats: "greenhouse", slug: "precisionmedicinegroup", company: "Precision Medicine Group" },
  { ats: "greenhouse", slug: "precisionaq", company: "Precision AQ" },
  { ats: "greenhouse", slug: "ashfieldmedcomms", company: "Ashfield MedComms" },
  { ats: "greenhouse", slug: "realchemistry", company: "Real Chemistry" },
  { ats: "greenhouse", slug: "nucleus", company: "Nucleus Global" },
  { ats: "greenhouse", slug: "beelinemedicines", company: "Beeline Medicines" },
  { ats: "lever", slug: "prolific-machines", company: "Prolific Machines" },
  { ats: "lever", slug: "convergentresearch", company: "Convergent Research" },
  { ats: "lever", slug: "e184", company: "e184" },
  { ats: "ashby", slug: "inductive-bio", company: "Inductive Bio" },
  { ats: "ashby", slug: "axiombio", company: "Axiom Bio" },
  { ats: "ashby", slug: "Capable", company: "Capable Labs" },
  // Lab software, informatics and science tools: application, customer-facing and product roles for a Ph.D.
  { ats: "lever", slug: "sapiosciences", company: "Sapio Sciences" },
  { ats: "greenhouse", slug: "elementbiosciences", company: "Element Biosciences" },
  { ats: "greenhouse", slug: "elsevier", company: "Elsevier" },
  // AI drug discovery: computational and data roles.
  { ats: "ashby", slug: "chaidiscovery", company: "Chai Discovery" },
  { ats: "greenhouse", slug: "inceptive", company: "Inceptive" },
  { ats: "ashby", slug: "cradlebio", company: "Cradle" },
  { ats: "ashby", slug: "achira", company: "Achira" },
  { ats: "lever", slug: "bioagilytix", company: "BioAgilytix" },
  { ats: "lever", slug: "enveda", company: "Enveda" },
  { ats: "lever", slug: "scholarrock", company: "Scholar Rock" },
  { ats: "lever", slug: "synthego", company: "Synthego" },
  // Life-science consulting and software for drug makers: entry-level consultant programs that take a Ph.D., many remote.
  { ats: "lever", slug: "veeva", company: "Veeva Systems" },
  { ats: "greenhouse", slug: "clearviewhealthcarepartners", company: "ClearView Healthcare Partners" },
  { ats: "greenhouse", slug: "putnamassociatesllc", company: "Putnam" },
  { ats: "greenhouse", slug: "synerg", company: "Syner-G" },
  // Medical communications and scientific publishing: writing and editorial roles, mostly remote.
  { ats: "greenhouse", slug: "plos", company: "PLOS" },
  { ats: "greenhouse", slug: "apothecom", company: "ApotheCom" },
  { ats: "lever", slug: "avalerehealth", company: "Avalere Health" },
  { ats: "greenhouse", slug: "inizio", company: "Inizio" },
  // Health data and lab software: data, support and customer-facing science roles.
  { ats: "greenhouse", slug: "flatironhealth", company: "Flatiron Health" },
  { ats: "greenhouse", slug: "komodohealth", company: "Komodo Health" },
  { ats: "ashby", slug: "owkin", company: "Owkin" },
  { ats: "ashby", slug: "uncountable", company: "Uncountable" },
  { ats: "greenhouse", slug: "arcadiascience", company: "Arcadia Science" },
  // Drug makers and biotech with chemistry, analytical and process roles (each board checked against its public list).
  { ats: "greenhouse", slug: "flagshippioneeringinc", company: "Flagship Pioneering" },
  { ats: "greenhouse", slug: "newlimit", company: "NewLimit" },
  { ats: "greenhouse", slug: "sendabiosciences", company: "Sail Biomedicines" },
  { ats: "greenhouse", slug: "virbiotechnologyinc", company: "Vir Biotechnology" },
  { ats: "greenhouse", slug: "nurix", company: "Nurix Therapeutics" },
  { ats: "greenhouse", slug: "kymeratherapeutics", company: "Kymera Therapeutics" },
  { ats: "greenhouse", slug: "kailera", company: "Kailera Therapeutics" },
  { ats: "greenhouse", slug: "beamtherapeutics", company: "Beam Therapeutics" },
  { ats: "greenhouse", slug: "edgewisetherapeutics", company: "Edgewise Therapeutics" },
  { ats: "greenhouse", slug: "hexagonbio", company: "Hexagon Bio" },
  { ats: "greenhouse", slug: "mineralystherapeutics", company: "Mineralys Therapeutics" },
  { ats: "greenhouse", slug: "maplighttherapeutics", company: "MapLight Therapeutics" },
  { ats: "lever", slug: "retro", company: "Retro Biosciences" },
  { ats: "lever", slug: "brainchildbio", company: "BrainChild Bio" },
  { ats: "lever", slug: "crescent-biopharma", company: "Crescent Biopharma" },
  { ats: "ashby", slug: "warp-sciences", company: "Warp Sciences" },
  { ats: "ashby", slug: "LatchBio", company: "LatchBio" },
  { ats: "ashby", slug: "latentlabs", company: "Latent Labs" },
  { ats: "ashby", slug: "mirror-physics", company: "Mirror Physics" },
  // Contract labs and manufacturers: analytical and bioanalytical roles.
  { ats: "lever", slug: "seranbio", company: "Serán BioScience" },
  { ats: "lever", slug: "kcasbio", company: "KCAS Bio" },
  // Materials, agriculture and consumer health: characterization, formulation and analytical chemistry.
  { ats: "ashby", slug: "periodic-labs", company: "Periodic Labs" },
  { ats: "ashby", slug: "monarchcrops", company: "Monarch" },
  { ats: "ashby", slug: "hims-and-hers", company: "Hims & Hers" },
];

/**
 * Employers whose careers page is on Workday, for a science search. Each is read only when the
 * person has an account there (or allowed one), since a job on Workday cannot be applied to without.
 * The tenant, data centre and site are the three parts of the employer's own careers link:
 * https://TENANT.wdDC.myworkdayjobs.com/en-US/SITE
 */
export const SCIENCE_WORKDAY_BOARDS: WorkdayBoard[] = [
  // Many large employers on Workday refuse the public search to a tool: some answer 422, which is why few are listed, and some
  // put a robot check in front of it. One behind a robot check costs one request a run, and discover says it was not read.
  { tenant: "sanofi", dc: 3, site: "SanofiCareers", company: "Sanofi" },
  { tenant: "lilly", dc: 115, site: "LLY", company: "Eli Lilly" },
  { tenant: "msd", dc: 5, site: "SearchJobs", company: "Merck" },
];

/**
 * Companies on SmartRecruiters, for a science search: drug makers and laboratories, and medical
 * communications agencies (science writing for a Ph.D.). The tool cannot send their forms (a robot
 * check every time), so their jobs go to the by-hand track (`DISCOVER.byHand`).
 */
export const SCIENCE_SMARTRECRUITERS_BOARDS: SmartRecruitersBoard[] = [
  { company: "AbbVie", name: "AbbVie" },
  { company: "Eurofins", name: "Eurofins" },
  { company: "CorbusPharmaceuticals", name: "Corbus Pharmaceuticals" },
  { company: "SyngentaGroup", name: "Syngenta" },
  { company: "Fapon", name: "Fapon" },
  { company: "FishawackGroupofCompanies", name: "Fishawack Health" },
  { company: "PublicisGroupe", name: "Publicis Health" },
  { company: "EVERSANA1", name: "EVERSANA" },
  { company: "INCResearch", name: "Syneos Health" },
  { company: "SGS", name: "SGS" },
  { company: "LGCGroup", name: "LGC" },
  { company: "Lonza", name: "Lonza" },
];

/** Every board the given jobs point at, merged with the seed list, deduped by ats+slug. */
export function boardsFromJobs(jobs: Job[], seeds: Board[] = SEED_BOARDS): Board[] {
  const map = new Map<string, Board>();
  for (const b of seeds) map.set(`${b.ats}:${b.slug.toLowerCase()}`, b);
  for (const j of jobs) {
    let b: Board | null = null;
    if (j.ats === "greenhouse") {
      const s = greenhouseSlug(j.url);
      if (s) b = { ats: "greenhouse", slug: s, company: j.company };
    } else if (j.ats === "lever") {
      const s = leverSlug(j.url);
      if (s) b = { ats: "lever", slug: s, company: j.company };
    } else if (j.ats === "ashby") {
      const s = ashbySlug(j.url);
      if (s) b = { ats: "ashby", slug: s, company: j.company };
    }
    if (b && !map.has(`${b.ats}:${b.slug.toLowerCase()}`)) map.set(`${b.ats}:${b.slug.toLowerCase()}`, b);
  }
  return [...map.values()];
}
