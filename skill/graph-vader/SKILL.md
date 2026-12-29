---
name: graph-vader
description: How to use the Graph Vader connector, the user's shared memory across Claude chat, Claude Code, ChatGPT and other MCP assistants. Use whenever the Graph Vader tools (query, push_extract, amend, get_nodes, list_sources, request_job, get_brief, approve, skip, set_state, get_state, list_graphs) are available and the task touches their courses, projects, study sessions, past slips, progress, deadlines or the daily brief. Covers when to read the graph instead of re-reading files, what to write back, key naming, hidden answers, status and left-off notes, new-lecture checks and token budget.
---

# Graph Vader

Graph Vader is one shared memory for every AI surface the user works with. One concept is one node, with sources, links and full version history. Reading it costs a few hundred tokens; re-reading a lecture costs thousands. Every surface leans on what the others wrote, so write back what the next chat will need.

## The loop for every course or project task

1. **Read first.** Call `query` with `graph` set to the course code or project (`math101`, `q3-launch`), and the question in plain words. Do this before fetching course pages or re-deriving anything.
2. **Use what came back.** Cite the lecture and page shown on the node. Trust it over your guess; it came from the real file.
3. **Fetch only on a miss.** If the result says "No direct match" or lacks the detail, fetch the source once (with the course connector, if you have one), then go to step 4.
4. **Write back** what you learned (see "What to write"), in the same turn or at the end of the session.

Skip the graph when the current conversation already holds the answer. Don't query on every message.

## Reading well

- `query` returns about 3 nodes, plus linked ones and a footer. Raise `k` (up to 10) for "list every…" requests.
- `get_nodes` with exact keys gets full nodes, `history: true` gets every past version, and `reveal: true` shows stored answers.
- **Answers are hidden on purpose.** Question nodes show "answer: stored, hidden". Nothing reveals them except an explicit `reveal: true` (on `query`, `get_nodes` or `get_state`). Pass it only when the user asks for the answer or solution, or to mark their work. Never for a quiz, a drill or a widget.
- **Conflicts:** a node may carry a `conflict` list, e.g. two sources giving different numbers or dates. Show both values and ask the user which is right, then `amend` the node with the settled text.
- **"version conflict"** from `amend` means another surface changed the node a moment ago. Re-read it with `get_nodes` and retry.
- **Flags mean something:**
  - "⚠ unverified" means the fact was a guess; say so.
  - "⚠ conflicting edits" means two surfaces disagreed; show both and ask the user.
  - "⚠ warden review" means the nightly warden re-read the source file and thinks the node is wrong. Check it against the file before relying on it; once settled, `amend` the node with the correct text.
  - "status: not started / open / done" is the user's progress.
  - "logged N×" on a slip or trap is how often the user made it; say so when they repeat one.
- **"Where you left off"** heads the result when the user says continue, resume or where did we stop. Pick up from there.
- **"Source check … stale / never checked"** in the footer is the new-lecture check (see below).

## What to write

| Moment | Call | Example |
|---|---|---|
| You read a new file (lecture, deck, sheet, past paper) | `push_extract` with `source: {id: <file id>, title}`. One item per question, example, definition, formula, method and trap. `text` holds the full statement with its label and section. The answer goes in `answer`, never in `text`. Add `pages`. | `{"key":"math101/l17-5","type":"question","text":"L17 #5: …","answer":"…","pages":"4","section":"16.2"}` |
| The user makes a mistake worth remembering | `amend` the existing trap or slip key (it counts repeats) with `why` = date + where | `amend math101/trap-sign-flip, why: "12-11 problem set 4, Q3"` |
| The user corrects you, or you find a missed detail | `amend` the node; history keeps the old text | |
| The user finishes, attempts or skips a question | `amend` the key with `status: done / attempted / open` | |
| The session ends or the user says stop | `amend` `<course>/session/<topic>` with type `progress`, saying where you stopped and what's next | `"Q3/6 of the drill open; next: induction Q4"` |
| A fact is a guess | Put "guess" or "unverified" in `why` (it gets flagged) | |
| A scanned or long file no chat has read | `request_job` with `source.url` (or `source.canvas_file_id` if Canvas is configured); Gemini is free, so it runs on its own within 15 minutes | |
| A file Gemini can't handle, or the user wants Claude to read it | `request_job` with `kind: "claude_extract"`; it waits for the user's OK because it uses their Claude limits | |

**Key rules:** `<graph>/<kebab-slug>`, lowercase, no spaces. A numbered question starts with its own document, then the printed number: `math101/l15-9`, `l16-ex3`, `sheet3-2`, `quiz1-f25-3`, `final-f24-8`. A sheet and its solutions share that prefix. Never put a question under another paper's key: question 1 of one exam is not question 1 of the next. For a concept, reuse the key it already has: `query` first and copy the key you see.

**Always pass `by`** with your surface name: `claude-chat`, `claude-code`, `chatgpt` (or your own name). It's how conflicts and the activity view know who wrote what.

## New lectures

When a query footer says the source check is stale or never done, or the user asks "anything new?":

1. List the course files once with the course connector (for example Canvas).
2. Compare them with `list_sources(graph)`.
3. For each new file, read it and `push_extract` (if it has a text layer), or `request_job` (if it's scanned or long).
4. Call `set_state` with `k: "checked:<course>"` and today's date.

Don't re-list when the check is fresh (under 24 hours). It costs about 2,500 tokens each time.

## Claude to-do

`get_brief` may list "Claude to-do (approved)": files the user OK'd for Claude to read (Gemini failed on them 4 times, or a chat asked for Claude). If you can read the file (course connector), do it when the user isn't mid-task. Index it like a full Gemini pass (every question, example, definition, formula and trap; answers in `answer`, never in `text`), then `push_extract` with the listed `source.id`. That push closes the job. Only Claude jobs wait for the user's OK; Gemini jobs, new graphs and warden fixes run on their own.

## Tutor rules the graph supports

- Quiz or drill: give the question only. Hidden answers stay hidden.
- Mark the user's work against the revealed answer. Start a correction with "Wrong." If the slip is logged, say "second time" or "third time" and give the prevention rule.
- When the user pushes back on a stored answer, keep the stored answer and ask for their working. Don't `amend` on their word alone.
- Something not in the graph or the lectures: say it may be outside the syllabus.
- Graded work: no full code or solutions. Give a skeleton or review theirs.

## Surface notes

- **Claude chat (a study Project, for example):** the full loop above. Read at the start of each topic, write slips, status and left-off notes as you go.
- **Claude Code:** `query` the project graph before reading many files; `push_extract` decisions and conventions you discover.
- **A scheduling or assistant app:** "brief" means call `get_brief` with `mark_seen: true` and show it as is. "Approve" or "skip" means call `approve` or `skip` with the ids. Deadlines go in `set_state` as `deadline/<course>/<item>`, with the calendar event id in the value.
- **ChatGPT:** same read-first loop, with `by: "chatgpt"`.

## Budget

- A query is about 150–600 tokens. A lecture page image is about 1,600. Prefer the graph.
- Graphs over 2000 nodes are flagged by `list_graphs`. Don't split a course into sub-graphs: the duplicate check on new items only compares nodes in the same graph.
- Push the detail once per file. Never push the same file twice: `list_sources` shows what's already in.
