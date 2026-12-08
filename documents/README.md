# documents/

Your files. Everything in this folder except this README is git-ignored.

| What | Where |
|---|---|
| The resume you want sent | `documents/resume.pdf` (`resume.path` in `data/profile.json` points here) |
| A transcript, for forms that ask for one | `documents/transcript.pdf` (`transcript.path` in the profile) |
| Your own Word resumes, one per kind of job | `documents/resumes/*.docx` (`resumeLibrary` in the profile) |
| A resume and a cover letter written for one job | `documents/tailored/<Company>_<Role>_<job id>/`: `resume.pdf`, `resume.md`, `cover.pdf`, `tailored.json` |
| Recruiter resumes printed only to look at | `documents/tailored-preview/<Company>_<Role>_<job id>/`: `resume-1p.pdf`, `resume-2p.pdf`, their `.md` and `.fit.json` |
| Your own resume and cover letter design | `documents/templates/<name>/resume.html` and `cover.html`, registered with `npx jev templates --add <folder> --name <name>` |

`/tailor <job id> --cover` (`npx jev tailor <job id> --cover`) writes the
tailored pair. `/tailor <job id> --pages 1` or `--pages 2` writes the
recruiter resume, laid out for the job and fitted to exactly that many
pages; add `--preview` to print it to `documents/tailored-preview/` without
attaching it to anything. `npx jev apply --tailor --cover` writes and
attaches them as it applies. Every number and every name in them is checked
against your profile before the PDF is made.
