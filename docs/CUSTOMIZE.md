# Making it yours

Everything about you is in data files, not in the code. `/profile` changes any of them with you.

## Which files to edit by hand

| File | What to change |
|---|---|
| `data/profile.json` | Your details, education, experience, projects, skills, work authorization, and `answers`: how recurring questions are answered (relocation, text messages, notice period, pay, agreements). JEV and Claude both follow this list |
| `data/bank.json` | Your starting draft for each common open question ("Why this company?", "Tell us about a project") |
| `data/voice.local.md` | How you write, so the answers read as yours |
| `documents/resume.pdf` | The resume the tool sends when you do not tailor one |
| `src/config.ts` | Every setting in one place: the job lists, the scoring and where ranks highest, how many forms run at once, how fast the tool works on each site, which Claude model writes, the resume and cover letter page limits |

## Where the jobs come from, and adding a board

Jobs come from public lists on GitHub (the SimplifyJobs internship and new-grad lists among them) and from the company boards those lists point at, read through the boards' own APIs for Greenhouse, Lever and Ashby. Workday postings are read from Workday's own posting data and are kept once you allow accounts with `/accounts`; until then they are filtered out. iCIMS, Taleo, Oracle and the other boards that want an account are filtered out, and a site found behind a sign-in during a run is remembered and skipped. [docs/SOURCES.md](SOURCES.md) describes each source and how to add one, and `data/imports/` takes a CSV of your own.

## Which jobs it keeps

The filters and the scoring are in `src/config.ts`: early-career titles only, the countries you may work in, how much a Vancouver, Canadian, remote or US posting is worth to you, and how old a posting may be (`/discover --max-age 30`). A posting that prefers another graduation date is ranked lower, not dropped: whether to apply is your decision.

## Custom resume and cover letter templates

The stock resume and cover letter are plain HTML with system fonts, printed to PDF by Chrome. To use your own design, make a folder with a `resume.html` and, if you want letters, a `cover.html`, written with these placeholders:

| Placeholder | What it prints |
|---|---|
| `{{name}}`, `{{headline}}`, `{{contact}}`, `{{summary}}`, `{{skills}}` | Your name, the role in the posting's words, your contact line, the summary written for the job, the skills joined with dots (`{{#skillList}}{{.}}{{/skillList}}` for one at a time) |
| `{{#experience}} ... {{/experience}}` | One block per job, with `{{title}}`, `{{company}}`, `{{location}}`, `{{when}}` and `{{#bullets}}{{.}}{{/bullets}}` inside |
| `{{#projects}} ... {{/projects}}` | The same, with `{{name}}`, `{{role}}`, `{{link}}`, `{{when}}`, `{{#bullets}}` |
| `{{#education}} ... {{/education}}` | `{{degree}}`, `{{field}}`, `{{minor}}`, `{{school}}`, `{{when}}` |
| Cover letter: `{{date}}`, `{{company}}`, `{{role}}`, `{{greeting}}`, `{{#paragraphs}}{{.}}{{/paragraphs}}`, `{{closing}}` | |

Then register it. The tool checks every placeholder, prints a test pair from the example profile, and refuses a template that does not render or runs long:

```bash
npx jev templates --add ~/my-template --name mine
npx jev templates --use mine
```

`npx jev templates` lists what is registered and which one `/tailor` uses. The stock pair is in `src/documents/templates/default/`, the easiest starting point to copy.

## A resume and a cover letter written for the job

Off by default: your applications carry the resume file in your profile.
Turn it on and the tool writes a one-page resume for each job from your
profile and the posting, and attaches that one instead.

```bash
npx jev tailor <job id> --cover --open
npx jev apply --count 10 --submit --tailor --cover
```

- `tailor` writes the documents for a job and shows you the PDFs. `apply
  --tailor` writes one per job as it goes. `apply --cover` also writes a
  cover letter wherever a form has a box for one, and uploads it or pastes
  it. Set `coverLetter` to `"when_asked"` in your profile to make that the
  default. With `"always"`, a form that has no box for a cover letter, but
  whose resume box takes several files (Workday's "Drop files here"), gets
  the cover letter in that box beside the resume.
- The resume is built from your own bullets, reordered and cut for the
  posting, with the posting's keywords used where your profile has the same
  thing. The cover letter names one specific thing from the posting and ties
  two or three of your facts to it.
- **Nothing is invented.** Every number and every name of a tool, a place or
  a company in the draft is checked against your profile in code. A draft
  that claims something your profile does not say is sent back once with
  the claims named, and refused if it still does. The keywords the posting
  wants and your profile cannot support are listed for you, not stuffed in.
- The PDFs are rendered by the tool's own Chrome, so there is nothing to
  install. They live in `documents/tailored/<Company>_<Role>_<job id>/` with the resume as
  Markdown next to it, git-ignored.

The method follows the drafter and verifier workflow of
[MadsLorentzen/ai-job-search](https://github.com/MadsLorentzen/ai-job-search)
(MIT), redone here in code against the profile instead of as a prompt.

## The recruiter resume, on exactly one or two pages

In Claude Code: `/tailor <job id> --pages 2`, `/tailor <job id> --pages 1`,
or add `--preview` to look before anything is attached. In a terminal:

```bash
npx jev tailor <job id> --pages 2
npx jev tailor <job id> --pages 1 --preview
npx jev tailor <job id> --pages auto --no-writer
```

- **What it is.** A resume the tool lays out for the job, from your profile:
  one column of real, selectable text, the standard section names an
  applicant tracking system looks for (Summary, Skills, Experience,
  Education, Publications, Projects, Additional Experience, and the optional
  Honors and Awards, Presentations, Additional Training, Leadership and
  Service), a headline and a three-line summary written for the job, and
  skills grouped (Analytical, Synthesis and Purification, Computational and
  Data, and so on) with the groups the posting needs first.
- **What it chooses.** The job's emphasis (analytical, synthetic,
  computational or non-bench) comes from JEV's `resume_kind` and the posting.
  Your bullets are ranked against the posting and the emphasis; the jobs
  that matter most get the most bullets, the rest are one line each under
  Additional Experience. Work writing or grading material for AI models is
  never the lead unless the posting is about AI models. The optional
  sections come from sentences of your `facts`, kept whole.
- **How it fits.** `--pages 2` fills page one to the bottom and stays at two
  pages; `--pages 1` fits one page at a readable size; `auto` takes the
  number in `DOCUMENTS.recruiter.pagesByEmphasis`. The tool prints each
  layout, measures the PDF (the page count, and how far down each page the
  text reaches), and adds or drops the least relevant content while choosing
  among the spacing presets in `DOCUMENTS.recruiter.densities`. Type never
  goes below `minFontPt`. When the target cannot be met it fails closed and
  says so: one full page instead of a second page with two lines on it, two
  pages instead of cramped type.
- **Whole sections.** On two pages no section starts on page one and ends on
  page two: page two always begins with a section heading. The measuring
  prints set each heading in its own near-black marker colour, so the PDF
  shows where every section starts. When the next section has to move to page
  two, the fit first tries a few steps less content, then spreads the gap left
  at the foot of page one over page one's section and job gaps (each widened
  by at most `stretchMaxGapPt`), so page one still ends full.
- **What it may say.** Only your profile's own bullets, skills and fact
  sentences, never reworded. The writer writes the headline and the summary
  and nothing else, and the whole page passes the same truth gate as every
  tailored document, plus rules of its own: no dash used as punctuation, no
  GMP or regulated-laboratory claim, no paper described with an author
  position your facts do not give it. A summary that fails twice is replaced
  by one built from your profile.
- **Where it goes.** `documents/tailored/<Company>_<Role>_<job id>/resume.pdf`
  with `resume.md`, as any tailored resume, so `apply` attaches it.
  `--preview` writes `documents/tailored-preview/<Company>_<Role>_<job id>/`
  instead (`resume-1p.pdf`, `resume-2p.pdf`, the Markdown and a `.fit.json`
  with the measured fill), which nothing ever attaches.
- **Making it your standing choice.** In `data/profile.json`:
  `"resumeBuilder": { "use": "recruiter", "pages": "auto" }`. `apply` then
  attaches the recruiter resume to every application. Leave it out and a
  profile with a `resumeLibrary` of Word resumes keeps using those.
  `--builder library|draft|recruiter` chooses for one command.
- **Publications.** A `publications` list in the profile (`title`, `authors`,
  `journal`, `year`, `position`, `note`) prints whole citations on bench and
  computational resumes: the authors with your name in bold, the title, the
  journal and the year. A non-bench resume prints the short form: journal,
  year and author position. `DOCUMENTS.recruiter.publicationStyle` sets this
  per kind of job. Without a list, a fact of the form "first author in
  Journal (2024)" prints the short form everywhere.
- **The template.** `src/documents/templates/recruiter/resume.html`. A copy
  of it in `documents/templates/recruiter/` is used instead, and
  `templates --use recruiter` also prints the plain tailored draft through
  it.

## Starting over

Delete `data/profile.json`, `data/bank.json` and `data/voice.local.md` and run `/setup` again. `npx jev memory --clear` forgets the remembered answers; `applications/` and `documents/` are yours to keep or remove.

## Tips for better results

### Profile depth matters

The writer may use only what your profile says. A bullet with a number in it ("cut page load by 44%") gives the writer something to tie to a posting; a vague one gives it nothing. Run `/profile` after each internship, project or course and add the facts. The tailored resume and the cover letter are only as specific as the profile is.

### Standing answers save you from repeating yourself

Every recurring question you answer by hand once (pay, relocation, start date, agreements, skill ratings) belongs in `answers` in your profile. The next form gets it right without you.

### Rehearse after a change

`/apply --dry` fills and checks forms without recording or sending anything. Read the values it reports after you change your profile or the code.

### Stay near your computer the first few runs

Boards sometimes email a code or show a "not a robot" check after Submit. The tool never types such a code or passes a check for you. It leaves that form open and filled, sends you a notification, opens your mail at a search for the code, and moves on to the next job, so a run never waits on you. Type the code or pass the check in the tool's Chrome window, then run `npx jev resume` and it records the application.
