---
name: report
description: "Turn a list of requests (a Word, a PDF, an email, notes — whatever the person brings) into a local page to review it with whoever asked: each item is the TASK, its related CAPTURE and, when the code can be read, the CHECK against it; open decisions are closed questions answered on the page. Use it when the user brings pending changes, review notes or bug lists about an app and wants to see what is left, decide, and follow what gets done."
---

# tandem:report — a list of requests, reviewed on a page

A report is a local page that you prepare so a person can go through a list of requests and decide.
You write the data (`report.json`); `tandem-report` validates it, builds the pages and serves them on
`127.0.0.1`; the person reads and answers in tandem's Chrome; you read the answers back from a file.

Run the program by path: `"${CLAUDE_PLUGIN_ROOT}/cli/tandem-report"` (below, `tandem-report`).

## The pattern: task, capture, check

Whatever the source is, read it looking for the same three things in every item. One request is one
item; do not merge two requests, do not split one.

The source can be the conversation itself. When the person asks for changes in chat, each request is
an item and their message is its source: quote it in `task.quote` exactly as they wrote it, without
tidying it up, and name the message in `task.ref`. They recognise their own words at a glance.

1. **The task** — what is asked, in the requester's terms (`task.asks`), and what has to change for it
   to be done (`task.change`). Keep where it comes from (`task.ref`, `task.n`) and, when it helps, the
   original words untouched (`task.quote`). A source often holds the request AND what the team answered
   to it (in many review documents, a whole paragraph in colour): the answer is not the request. Quote
   it as `{ "text": "…", "reply": true }` and the page labels it "Respuesta del equipo". If it says the
   thing is done, read the code: when it is, the item does not go in; when it is not quite, it is `claimed`.
2. **The related capture** — the screen the task is about. If the source brought a screenshot next to
   the request, that is the item's `capture.source`. Then take the screen as it is today with tandem's
   browser and file it as `captures/<id>.png`. Say where it is (`capture.screen`, `capture.route`) and
   how to get there (`capture.steps`).
3. **The check against the code, when you can read it** — open the code that draws that screen and
   see whether what is asked is there. Say what you read (`check.files`) and what you found
   (`check.found`). The verdict is the item's `kind`:

   | `kind` | It means | Needs |
   |---|---|---|
   | `missing` | It is not in the code | `check.files` |
   | `partial` | A part is there | `check.files` |
   | `claimed` | The source says it is done; the code says not quite | `check.files` |
   | `decide` | It cannot be done until someone decides | a `question`, or a `note` with the decision |
   | `unchecked` | You could not read the code | no `check` |

   Never write `missing`, `partial` or `claimed` from the screen alone or from memory: those three are
   statements about the code. If you did not read it, the item is `unchecked`, and the page says so.
   What the code already does in full does not go in the report.

## Minimum requirements

`tandem-report check <report>` enforces them and prints, item by item, what is wrong:

- The report has a `title`, its `groups` and at least one item.
- Every item has an `id` (lowercase, digits, hyphens: `fac-01`), a `group` from the list, a `title`, a
  `kind`, and its task: `task.asks` and `task.change`.
- `missing`, `partial` and `claimed` name the files that were read.
- A question has 2 to 4 options. The first one is the one you recommend; the page says so.
- A resolved item says what was done (`resolved.done`) and how it was verified (`resolved.checked`).
- Images live under `captures/` in the report's folder.

`check` also reports how much of the pattern is covered: items with no capture yet, items unchecked.

## Steps

1. `tandem-report init <name> --title "<title>"` → prints the folder
   (`~/.claude/tandem/reports/<name>`). Reports live in tandem's data dir, outside any repository:
   captures of a real app show real people's data.
2. Read the source and write `report.json` in that folder (reference below).
3. Take the captures. With the screen open in tandem's browser, `browser_take_screenshot` (it writes
   under `~/.claude/tandem/output/`), then `tandem-report shot <name> <id> <image>`.
4. Read the code for each item and fill `check` and `kind`.
5. `tandem-report check <name>` until it is clean.
6. `tandem-report serve <name>` in the background → `serving:http://127.0.0.1:8799/`. Open that URL
   with `browser_navigate` so the person sees it in the shared Chrome. The pages reload by themselves
   when you change the data or add a capture; a mistake in the data shows as a notice on the page and
   the last good pages stay.
7. When the person has answered, `tandem-report answers <name>` → what was answered (option chosen,
   its text, the note) and what still waits. An answer marked `stale` was given to a question you
   changed afterwards: do not act on it without asking again.
8. When an item is done, add `resolved` to it, with its "now" captures
   (`tandem-report shot <name> <id> <image> --after` prints the path to list). It moves to
   "Resueltos" with the screen before and after. If something remains, say it in
   `resolved.remaining`: it stays among the pending ones too.

## The four pages

- **Inicio** (`index.html`): the day at a glance.
- **Plan de hoy** (`plan.html`) and **Tratando** (`now.html`): from the optional `today.json` — what
  blocks the work, the plan's steps, the points to decide now (each one a question), what is in
  progress, decided or parked.
- **Pendientes** (`items.html`): every item as a card, the resolved ones on top. A bar of views (to
  answer, open, without a capture, unchecked, resolved), filters by group, kind and status, a search box.

## `report.json`

```json
{
  "title": "Pendientes de la revisión de diciembre",
  "intro": "Optional paragraph under the title.",
  "source": { "name": "Revisión de diciembre", "kind": "Word", "date": "24/12/2026" },
  "groups": ["Facturación", "Laboral"],
  "items": [
    {
      "id": "fac-01",
      "group": "Facturación",
      "title": "Buscar facturas por rangos",
      "kind": "missing",
      "task": {
        "asks": "Poder filtrar las facturas por un rango de números y de fechas.",
        "change": "Añadir «desde / hasta» a la cabecera de la tabla.",
        "ref": "Revisión de diciembre · punto 1", "n": 1,
        "quote": ["The request as written, one paragraph per entry.", { "text": "What the team answered.", "reply": true }]
      },
      "capture": {
        "screen": "Facturación › Facturas", "route": "/billing/invoices",
        "steps": "How to reach the screen.", "mark": "What to look at in it.",
        "source": "captures/source/fac-01.png"
      },
      "check": { "files": ["front/src/pages/Invoices.vue"], "found": "The table only searches by text." },
      "question": { "context": "Why it is asked.", "text": "¿…?", "options": ["Recommended", "Other"], "image": "captures/q-fac-01.png" },
      "clarification": { "date": "2026-12-28T10:00", "text": ["Answer to a doubt the person left."] },
      "status": "open",
      "note": "Shown highlighted: who has it, what was decided.",
      "resolved": { "date": "29/12/2026", "done": "…", "checked": "…", "captures": ["captures/fac-01.after-1.png"], "remaining": "…" }
    }
  ]
}
```

Only `id`, `group`, `title`, `kind` and `task.asks` / `task.change` are required in an item.
`status` is `open` (default), `closed` (closed or waiting for a reply), `deferred` or `other`
(someone else has it). A `clarification` dated after the person's answer brings the question back
as "to review".

## `today.json` (optional)

```json
{
  "blocker": { "title": "Parado: …", "text": "What is needed to go on." },
  "plan": { "title": "Plan de hoy", "steps": [{ "title": "…", "text": "…", "detail": ["…"], "status": "done" }] },
  "points": [
    { "id": "t-sufijo", "n": 2, "group": "Facturación", "title": "…", "now": "How it is.", "proposal": "What you propose.",
      "question": { "text": "¿…?", "options": ["Sí", "No"] }, "item": "fac-02", "resolved": ["fac-02"] }
  ],
  "in_progress": [{ "n": 2, "text": "…", "short": "for the index" }],
  "decided": [{ "n": 3, "text": "…" }],
  "parked": [{ "n": 5, "text": "…" }],
  "done": { "title": "Hecho", "sub": "Where it is." }
}
```

A step's `status` is `done`, `doing` or `todo` (default). Point ids and item ids share one space.
A point's `item` is the id of the item the question comes from: under the question the page shows what
the source says, the screen before the change with the date of its capture, and a link to the card.

## Rules

- **Real data stays out of git.** The report's folder is in tandem's data dir for that reason. Do not
  copy captures, answers or the source document into a repository.
- **Do not state what you did not verify.** `check.found` is what you saw in the files you name;
  `resolved.checked` is how you actually verified the fix.
- **Questions are closed.** Two to four options the person can pick without writing; the free text
  is for the nuance. One decision per question.
- **Write for the person who asked**, in their language and their words, not in the code's.
- The server only listens on `127.0.0.1` and only answers its own page. Stop it when the review is
  over (it is a background process of yours).
