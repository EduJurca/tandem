# Reports

A report is a local page to go through a list of requests with whoever asked for them. Claude writes
it from what you bring (a Word, a PDF, an email, your notes); you read it in tandem's Chrome, answer the
questions on the page, and Claude carries on from your answers.

> Here is the review document for the billing module. Make a report of what is left to do.

## What is in a report

Every item follows the same pattern:

1. **The task**: what is asked, in the requester's words, and what has to change.
2. **The related capture**: the screen it is about, as it is today (and the one that came with the
   request, if there was one). What the item touches is marked on it with a red box and a text that
   says what happens there; a dashed box means something that is missing.
3. **The check against the code**, when Claude could read it: which files it read and what it found.
   An item whose code was not read is labelled "Sin verificar"; it is never presented as checked.

From one report to another only the **groups** change: they are the sections of the source itself.
The kinds ("Falta", "A medias", "Se da por hecho", "Hay que decidir", "Sin verificar"), the statuses
and the tabs of "Resumen" are the same in every report, so a report reads like the previous one.

When something cannot be done without a decision, the item carries a closed question (2 to 4 options,
the recommended one first). You pick one, add a note if you want, and press "Guardar". When an item is
done it moves to "Resueltos" with the screen before and after, what was done and how it was verified.

## The pages

| Page | What it shows |
|---|---|
| Inicio | The day at a glance: what blocks the work, the questions waiting for you, the plan, what is in progress |
| Plan de hoy | The steps of the day: done, in progress or pending |
| Tareas | What is open right now, one part at a time in tabs: to decide (each point with its question, and the questions that go inside an item), to review (what is finished and waits for your go-ahead), in progress, decided, parked, done |
| Resumen | On top, a summary: the report's intro and a table with how many items each group has in each status, whose numbers lead to them. Scrolling down lands on the list: every item as a card across the width, in tabs by status with their counts (open, closed or waiting, deferred, someone else's, resolved, all; and to answer, while something waits), filters by group and kind, and a search box. Ten per section and a button for the rest. A card folds to one line (kind, title, group, reference, id); what you fold is remembered, and the tab and the group go in the address |

When the report says which project it is about (`project` in `report.json`), "Tareas › En marcha" lists, under the tasks, the
Claude Code agents working there at that moment — only their short description, when they started, how
long they have been running and their last sign of life — and removes them when they finish. The agents
launched by a workflow are not listed.

You can write to an agent while it works: "Añadir Comentario" under it opens a box for a clarification or
one more detail. The page stores the note; the Claude Code session that launched the agent passes it
on and marks it, and the page shows where it is ("Enviado, sin leer", "Pasado al agente a las 10:32")
and the reply if there is one. What you are writing survives a reload. If the agent finishes before
the note is passed on, it stays under "Para la revisión"; the ones that were passed on stay under
"Tus comentarios", with the reply, until you remove them.

What Claude finishes waits for you in "Por revisar": each piece of work in one line that opens to what was asked, what
was done, and the screen before and after. "Está bien" or "Hay que cambiar algo"; nothing is pushed until you say it
is right. If what was done, how it was checked or a capture changes after your "Está bien", it comes back to
"Por revisar" marked "Ha cambiado": a go-ahead is for what you saw.

The pages reload by themselves when Claude changes the data or adds a capture. If you are in the
middle of writing an answer, they tell you instead of reloading, and what you were writing is still there
when you look at the changes. An answer is only saved for the question and the option you had in front of
you: if they have changed meanwhile, nothing is saved and the page says so. The interface is in Spanish for now.

## Where it lives

`~/.claude/tandem/reports/<name>/` (under `TANDEM_DATA_DIR` if you set it):

| File | What it is |
|---|---|
| `report.json` | The items |
| `today.json` | Optional: blocker, plan, points to decide, in progress, decided, parked |
| `captures/` | The images; `captures/<id>.png` is how the item looks today |
| `answers.json` | What you answered on the page |
| `messages.json` | The notes you wrote to the working agents, with what became of each. The page and the command take turns to write it (`messages.json.lock`, there only for an instant); a turn left by a program that died is released after 3 seconds |
| `refs-check.json`, `sources/` | Only after `refs`: the result of each reference and the text of its page |
| `close.json` | Only in research: whether each source holds its answer, and when it was closed. Written by turns, like the notes |
| `site/` | The generated pages |

Captures of a real application show real people's data, which is why a report is kept in tandem's data
dir and not in your project: **do not copy it into a repository.**

## The command

```
tandem-report init <name> [--title <text>]    create the folder with an empty report.json
tandem-report check <report>                  validate, and say what each item still lacks
tandem-report build <report>                  write the pages
tandem-report serve <report> [--port <n>]     serve on 127.0.0.1 (default 8799), rebuild on change
tandem-report shot <report> <id> <image> [--after]
tandem-report answers <report>                what was answered and what waits, as JSON
tandem-report messages <report> [--all] [--wait]
                                              the notes for the agents that wait to be passed on
tandem-report message <report> <id> [--status delivered|done] [--reply <text>]
tandem-report captures <report>               capture each quoted phrase on its page, marked
tandem-report judge <report>                  the claims whose source is still to be judged, as JSON
tandem-report judge <report> <question> <ref> holds|partly|no --why <text>   does the source hold the answer?
tandem-report close <report>                  close a research report, or say what is missing
tandem-report refs <report | file.json>       are the quoted phrases on the pages they link to?
tandem-report list | path <name>
```

`<report>` is a name or the path to a report's folder. From Claude Code it is `/tandem:report …`.
The format of the two data files and the rules for writing them are in the
[`report` skill](../skills/report/SKILL.md); there is a made-up example in
[`examples/report/`](../examples/report/).

## Research reports

With `"type": "research"` in `report.json`, each item is a question with its answer, and each sentence of the
answer carries its source beside it, as `[@key]`. There are two pages: **Inicio** (the summary, the questions and
the options to decide) and **Bibliografía**. A number opens its source: the exact phrase and its capture.

- Every source has a `proof`: `quote` (a phrase), `data` (a table, a count) or `measure` (your own test).
- The certainty of an answer (high, medium, low) is worked out from five yes/no questions; nobody writes it.
- What goes against an answer is shown next to it, with why it does not change it.
- You say "Está bien" or "Hay que cambiar algo" to each answer, and pick one of the options at the end. "Está bien"
  accepts the conclusion: it does not authorize anything else. If the answer or one of its sources changes afterwards,
  you are asked again.

**Closing it.** `tandem-report close` does not close a report with something half done, and the top of the page says what
is missing. These hold it back:

- A question without an answer that is not deferred, or an answer with no source, with its certainty by halves or with
  something against it unexplained.
- A phrase nobody looked for, or that `refs` did not find and nobody has opened by hand.
- A source of which nobody has said whether it holds the answer (`tandem-report judge`), or that does not hold it. If it
  holds it in part, the certainty has to say so.
- What is left to check, or what was looked for against, not written; no date of reading; no summary, or one over 120 words.

If the data change after closing, the page says it has changed since then.

The format is in the [`report` skill](../skills/report/SKILL.md).

## Checking quotes

`tandem-report refs` opens the link of every reference and looks for the phrase it quotes. The references are
a list in `report.json` (`references`) or in any JSON file, so it also works for an ordinary document. It is
the only command that goes out to the internet: `check`, `build` and `serve` never do.

```json
[{ "id": "fab-2026", "type": "webpage", "title": "Limits", "URL": "https://example.org/limits",
   "custom": { "proof": "quote", "quote": { "exact": "up to 8,000 rows", "prefix": "Each sheet can hold " } } }]
```

| Result | What it means |
|---|---|
| `found` | The phrase is there, the same one. Whether it supports what is claimed is for someone to judge |
| `not_found` | The page was read and the phrase is not on it, or the page no longer exists (404, 410) |
| `unknown` | It could not be read: blocked, no answer, almost no text, or a PDF without `pdftotext` (poppler) |
| `nothing_to_search` | A figure or a measure (`"proof": "data"` or `"measure"`): there is no phrase to look for |

- Only spaces, quotation marks and dashes are levelled. **One that merely looks like it is never `found`**: both
  are shown, since the difference may be a "not".
- `[…]` in a quote joins pieces that must be there, in that order.
- It removes nothing: a `not_found` or an `unknown` means that someone has to open the page.
- It does not run JavaScript. If a page paints its text with it, the phrase comes out as `unknown` or `not_found`.
- Link to the file and not to the front page of a project, or the phrase will not be there.
- `refs-check.json` keeps, for each phrase, a mark that changes with the phrase and with its link.

## Capturing quotes

`tandem-report captures` opens the page of every quoted phrase, marks it in yellow, brings it to the centre and files the
image as `captures/<reference>.<mark>.png`. The mark changes with the phrase and with its link, so an old capture is never
shown beside a new phrase. It goes over several pages at once: 27 took half a minute.

- There is an image only if the phrase is **the same one**, in sight and marked. If not, it says why.
- What covers the phrase (a cookie notice, a fixed bar) is hidden for the image. Nothing is accepted or clicked.
- It uses its own Chrome, without a window and with an empty profile that is deleted at the end: neither tandem's
  shared browser nor anybody's sessions. A site that asks for a login or blocks robots has to be captured by hand.
- PDFs are not captured. Those already taken are not repeated, unless you add `--again`.

## Security

- The server listens only on `127.0.0.1`.
- It answers only its own page: every request (pages and captures too, not just the answers) must
  carry the server's own `Host`, and no foreign `Origin` or `Sec-Fetch-Site`. Without that, a website
  could read your captures by pointing a name of its own at `127.0.0.1`.
- It serves the four pages and the images under `captures/`, nothing else: not the data files, not
  the answers, no folder listings.
- The browser of `tandem-report captures` goes out through a proxy of its own that only lets public addresses through,
  redirections and whatever the page itself asks for included. It cannot reach your network nor this computer.
- `tandem-report refs` opens links that an AI wrote after reading other people's pages. It only opens `http` and
  `https`, on public internet addresses, and checks it again at every redirect: never your computer or your
  home network. It sends no data of yours, only a generic program name. What it saves in `sources/` is other
  people's text: information, not instructions.
- Like the debugging port, it has no password. While the report is being served, any program on your
  computer (another user's too, if you share it) can read it, answer in your name, "Está bien" included,
  and leave notes for the agents. Another website cannot. Stop the server when the review is over.
- So the go-ahead on the page is not the last word: before pushing, Claude says in the chat what it is
  about to push and by which go-ahead. If it names one you did not give, stop it.
