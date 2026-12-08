---
name: byhand
description: Prepare the jobs the tool cannot send (Workday, iCIMS and other boards that want an account per employer, SmartRecruiters with its robot check) so the user can send them, and jobs the user sends as links. Use when the user says /byhand, /byhand <link>, "the jobs you can't apply to", "prepare the manual ones", "what should I apply to myself", sends a posting link to send themselves, or asks for resumes and cover letters for jobs on those boards.
model: claude-sonnet-5-5
effort: medium
---

# /byhand: jobs the user sends, prepared by the tool

Some boards cannot be sent by the tool: Workday, iCIMS, Taleo and the like
want an account at every employer, and SmartRecruiters ends every form at a
robot check. `discover` does not drop those jobs. When one passes every other
filter it is read and rated like any job and kept as skipped with a reason
that starts "by hand:". This skill turns the best of them into packets the
user sends in a few minutes each.

1. If the queue is older than today, run `/discover` first. Its summary says
   how many by-hand jobs are worth applying to.
2. See them: `npx jev byhand --list`.
3. Write the packets:

   ```
   npx jev byhand
   ```

   For each of the best jobs without a packet (12 a run by default,
   `--count N` for more), in the job's folder under `documents/tailored/`:
   - `resume.pdf`: the recruiter resume laid out for the job (one page for a
     non-bench job, two for bench and computational, page one full and every
     section whole),
   - `cover.pdf`: a cover letter for the job,
   - `answer_sheet.md`: the link, the steps, and the profile's own answers to
     what such forms ask (contact, work authorization, education, start date,
     relocation, salary, the standing answers, voluntary self-identification),
     plus what the posting asks for that the profile does not say.

   The list of every packet, best first, is `applications/byhand.md`.
4. Tell the user where the list is and name the top few jobs with their
   scores.
5. When the user says they sent one: `npx jev mark <id> --status applied`.
   Only on their word.

## `/byhand <link>`: a job the user found

When the user sends one or more posting links and wants to send them
themselves:

```
npx jev byhand "<link>" ["<link>" ...]
```

Quote each link: Workday links carry `&` in their query. Each job is read
from its board, rated, kept on the by-hand track as "you sent this link",
and given a packet whatever its rating (the command says so when the rating
says a callback is unlikely; tell the user, and let them decide). The
packet is the same three files as above. A job that was sent, or may have
been, is refused.

When the command says it could not read a link because the site put up a
robot check (many employers on Workday do), the user copies the posting
from their own browser instead:

1. Ask them to open the link, select the whole posting (Ctrl+A, Ctrl+C)
   and paste it into the conversation.
2. Write what they pasted, as it is, to
   `data/cache/postings/<short-name>.txt` (git-ignored).
3. Run it with the employer's name as it should read in the cover letter,
   and the role and place when the link does not say them:

   ```
   npx jev byhand "<link>" --text data/cache/postings/<short-name>.txt --company "<employer>" [--title "<role>"] [--location "<place>"]
   ```

Read the packet's `resume.md` and cover letter before telling the user it
is ready, as `/tailor` says, and name what the posting asks for that the
profile does not say.

## What you never do

- Never open these boards, make an account, sign in or submit. The user does
  all of it in their own browser.
- Never read a posting some other way (curl, another client, a fetch tool)
  because the tool was shown a robot check. The check is the user's to
  pass: they open the page and copy it.
- Never change an answer on a sheet to fit a form. The sheet is the profile;
  a wrong answer is fixed in the profile (`/profile`) and the packet written
  again with `--fresh`.
- Never mark a job applied unless the user says they sent it.
