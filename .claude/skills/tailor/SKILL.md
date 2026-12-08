---
name: tailor
description: Write a resume, and optionally a cover letter, for one or more queued jobs from the user's profile. Use when the user says /tailor, "tailor my resume for this job", "write a cover letter for", or wants the application to carry a resume written for the posting. Every claim is checked against the profile before the PDF is made.
model: claude-sonnet-5-5
effort: high
---

# /tailor: a resume and a cover letter written for one job

The user types `/tailor <job id>`, `/tailor <job id> --pages 1`,
`/tailor <job id> --pages 2`, or `/tailor <job id> --pages 2 --preview`.
The CLI does the writing. Run from the repo root:

```
npx jev tailor <job id> [<job id> ...] [--cover] [--fresh] [--open]
npx jev tailor <job id> [<job id> ...] --pages 1|2|auto [--preview] [--no-writer] [--cover]
npx jev tailor <job id> --builder recruiter|library|draft
```

## The recruiter resume, on exactly one or two pages

`--pages` asks for the recruiter resume: one column of real text with the
standard section names, a headline and a three-line summary written for the
job, skills grouped by what the posting asks for, and the profile's own
bullets chosen and ordered for the posting. The tool reads the emphasis of
the job (analytical, synthetic, computational or non-bench) from JEV's
`resume_kind` and the posting, then fits the page:

- `--pages 2`: page one full to the bottom and exactly two pages.
- `--pages 1`: one page at a readable size, never cramped.
- `--pages auto`: two pages for bench and computational jobs, one for
  non-bench, as `DOCUMENTS.recruiter.pagesByEmphasis` says.

It prints each layout through Chrome and measures the PDF, adding or
dropping the least relevant content and choosing among fixed spacing
presets. Type never goes below `DOCUMENTS.recruiter.minFontPt`. When the
target cannot be met it says why and prints the safer layout: one full page
rather than a second page with two lines on it, two pages rather than
cramped type.

`--preview` prints to `documents/tailored-preview/<Company>_<Role>_<id>/`
(`resume-1p.pdf`, `resume-2p.pdf`, the Markdown, and a `.fit.json` with the
page count and fill). A preview is never attached and does not touch
`documents/tailored/`. `--no-writer` builds the headline and summary from
the profile instead of asking the writer. Without `--preview` the resume
goes to `documents/tailored/` like any tailored resume, and `apply`
attaches it.

The writer writes only the headline and the summary. Everything else is the
profile's own words. The page is held to the truth gate before it prints: a
number, tool, title or employer the profile does not hold, a dash used as
punctuation, any GMP or regulated-laboratory claim, a paper given an author
position the facts do not give it, or work training AI models named as a
strength for a job that is not about AI models. A headline or summary that
fails twice is replaced by one built from the profile.

To make it the standing choice for every tailored application (including
`apply`), set in `data/profile.json`, with `/profile`:

```json
"resumeBuilder": { "use": "recruiter", "pages": "auto" }
```

Without that, a profile with a `resumeLibrary` of Word files keeps using
them, and the `library` path is unchanged. Publications print best from a
`publications` list in the profile (`title`, `journal`, `year`, `position`);
without one they are read from a fact such as "first author in Journal
(2024)".

When you show the user a recruiter resume, report the page count and fill
the command printed, and the keywords it says the profile does not hold.

It asks the writer for a one-page resume (and, with `--cover`, a one-page
cover letter) built from the profile and the posting, checks every number
and every capitalized name in the draft against the profile, renders the
PDFs through the runner's own Chrome, and keeps them in
`documents/tailored/<Company>_<Role>_<job id>/`: `resume.pdf`, `resume.md`, `cover.pdf`,
`tailored.json`.

A job id comes from `queue` or `log`. A draft that claims what the profile
does not say is refused with the claims named; fix the profile with
`/profile` if the claim is true, and run again.

## Using the documents in an application

- `apply --tailor` writes the resume for each job and attaches it instead of
  the profile's resume file.
- `apply --cover` also writes a cover letter wherever a form has a box for
  one, and uploads it or pastes it. Without `--cover`, a form that requires a
  cover letter is still skipped, as the profile says.
- `coverLetter: "when_asked"` in `data/profile.json` makes every `apply`
  behave as if `--cover` was given. `"always"` does that too, and also puts
  the cover letter beside the resume in a resume box that takes several
  files (Workday's "Drop files here") when the form has no box for one.

## Templates

The PDFs come from the template in use: the stock one, or one the user
registered with `npx jev templates --add <folder> --name <name>` and chose
with `--use <name>`. `npx jev templates` lists them. A template is a folder
with `resume.html` and `cover.html` in the small placeholder language the
README's "Custom resume and cover letter templates" section describes.
Registering runs a test print; a template that fails is not kept.

## What you check before the user sends anything

Open `resume.md` and the cover letter text and read them. The rule is the
project's: nothing about the candidate that the profile does not say. If a
sentence reads as a stretch, tell the user which one and run again with
`--fresh` after the profile is fixed. Never edit the PDF or the JSON by
hand to get a claim in.
