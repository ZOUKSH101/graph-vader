# Graph Vader

Graph Vader is a shared memory for your AI assistants. It is an MCP server that runs on Cloudflare Workers with a D1 (SQLite) database. Claude chat, Claude Code, ChatGPT and any other MCP client read from it before they re-read your documents, and write back what they learned: facts, formulas, decisions, mistakes, progress and where you left off. One concept is one node, with sources, links and full version history, so a question costs a few hundred tokens instead of re-reading a whole file. Gemini (free tier) indexes scanned or long files in the background, and a nightly "data warden" checks that the graph stays healthy.

```
 Claude chat ─┐
 Claude Code ─┤                          ┌──────────────────────────┐
 ChatGPT ─────┼─► MCP (HTTP, secret URL) ─► Cloudflare Worker + D1  │──► Gemini
 other MCP ───┤                          │  nodes · edges · sources │    (extraction,
 dashboard ───┘                          │  jobs · state · history  │     warden audit)
                                         └──────────────────────────┘
                                              ▲ one cron: queue every 15 min, warden nightly
```

## Features

- **12 MCP tools** (listed below): query, write, amend, inspect, queue jobs, brief, approve, shared state.
- **Hidden answers.** Question nodes keep their answer in a separate field. It is shown only when a query asks for an answer, a solution or a check, or when a tool asks to reveal it, so quizzes and drills do not leak answers.
- **Statuses and version history.** Mark questions `done`, `attempted` or `open`. Every amend keeps the old text. Repeated slips are counted ("logged 3x"). Conflicting edits from two assistants are flagged and both versions are kept.
- **Every document keeps its own keys.** Numbered questions start with their document (`quiz1-f25-3`, `sheet3-2`), and a sheet and its solutions share that prefix. An answer key therefore fills in the paper it belongs to, never question 3 of another one. When the same paper is read again, a fuller wording of a question replaces the shorter one; the old text stays in history. A different fact under a key that is already taken becomes its own linked node (`key--source`) instead of being mixed in.
- **Disagreements are kept, not overwritten.** Different numbers in the same statement are flagged as a conflict. A second, different answer goes to history and the node says so. Answers from a solutions file outrank the ones Gemini worked out by itself.
- **Left-off notes.** A `<graph>/session/<topic>` progress node tells the next chat where you stopped.
- **Freshness.** A query reports when the graph was last compared with its real source, so assistants know when to look for new files.
- **Approval policy.** Only Claude jobs wait for the user's OK, because they spend Claude limits. Gemini jobs, new graphs and warden fixes run on their own; a file that is already queued is not queued again.
- **Nightly data warden** (cron, UTC):
  - health checks on the database and queues;
  - review of queued requests (duplicates, files that will fail);
  - retries of failed jobs, with a second Gemini key lane when the main key's quota is exhausted;
  - an optional Canvas new-file check (runs only when `CANVAS_TOKEN` is set);
  - repair tasks for question nodes with a missing answer, unresolved conflicts and empty stub nodes;
  - a daily file audit: it re-reads one source file and compares it with what the graph holds.
- **Escalation.** Temporary errors (quota, timeouts) are retried; after 4 failed attempts, or at once for a permanent error such as a file the hub can't download, the file becomes a Claude to-do for the user to approve instead of failing silently.
- **Dashboard.** A graph view, approvals, activity per assistant and warden results at `/ui/<URL_KEY>`.
- **Optional Windows desktop app** (`app/`): an Edge app window with a taskbar icon that proxies the dashboard locally, so the secret key never appears in a shortcut.

## Quick start

Full instructions are in [SETUP.md](SETUP.md). In short:

```bash
npm install
npx wrangler login
npx wrangler d1 create graph-vader        # copy the id into wrangler.toml
npx wrangler d1 execute graph-vader --remote --file schema.sql
npx wrangler deploy
npx wrangler secret put URL_KEY           # a long random string (see SETUP.md)
```

Then add `https://<your-worker>.workers.dev/mcp/<URL_KEY>` as a connector in your assistants ([CONNECT.md](CONNECT.md)).

## Tools

| Tool | What it does |
|---|---|
| `query` | Find the best matching nodes (with sources and links) for a plain-words question. |
| `push_extract` | Write new items from a source: one item per concept, with links, pages, and answers kept apart from text. |
| `amend` | Correct a node, set its status, log a slip or write a left-off note. The old version is kept. |
| `get_nodes` | Fetch full nodes by key, optionally with history or revealed answers. |
| `list_sources` | List the files already in a graph, plus queued jobs, to spot new material. |
| `list_graphs` | List graphs with node counts; flags graphs over the node cap. |
| `request_job` | Queue a file for Gemini extraction, a Claude extraction, or a new graph. |
| `get_brief` | Summarize what was added and what waits for approval. |
| `approve` | Approve pending jobs by id (or all). |
| `skip` | Skip pending jobs; they stay hidden for a day. |
| `set_state` | Store small shared state (deadlines, progress, checked dates, limits). |
| `get_state` | Read shared state by key or prefix. |

## Cost

Graph Vader is designed to run for free:

- **Cloudflare** Workers and D1 free tier is plenty for a personal graph. Graph Vader uses 1 of the 5 cron triggers the free plan allows per account.
- **Gemini** free tier covers extraction and the warden audit. If a quota is hit the job is retried later.
- No other paid services are involved. Your assistants' own usage is whatever you already pay for; Graph Vader lowers it by answering from the graph instead of re-reading files.

## Security

- The `URL_KEY` in the path is a bearer secret. Anyone with the connector URL can read and write your graph. Generate a long random value, never commit it, and rotate it with `npx wrangler secret put URL_KEY` if it leaks (then re-paste the new URL in every assistant).
- Wrong keys get a plain 404.
- Answers are hidden by default (see above).
- Canvas integration is optional and off unless you set `CANVAS_TOKEN`; the token is only used to read files and course lists. Use a read-only token and rotate it if it leaks.
- Secrets live in Cloudflare secrets, never in `wrangler.toml`.

## Limitations

- The Cloudflare free plan allows about 50 outbound subrequests per invocation. Each Gemini job therefore runs in its own invocation, started through the worker's `SELF` service binding, one job at a time.
- Gemini free quotas are per Google Cloud project and can run out; jobs are retried, and the warden can use a second key from a separate project.
- A graph is capped at 2000 nodes (`NODE_CAP`); bigger graphs are flagged in list_graphs and the nightly health check. Don't split a course into sub-graphs: the duplicate check on new items only compares nodes in the same graph.
- Canvas file links are signed and expire, so files are fetched through the API by id rather than stored as links.
- Search is SQLite full-text search, not embeddings: good for names, terms and keywords, weaker for vague paraphrase.

## Project layout

| Path | Contents |
|---|---|
| `src/worker.js` | The whole worker: MCP server, graph logic, jobs, warden. |
| `src/ui.html`, `src/ui.js` | The dashboard (single page, no build step). |
| `schema.sql` | D1 schema (safe to re-run). |
| `scripts/` | Optional Windows helpers (deploy, secrets, scheduled tasks), the laptop runner and the graphify importer. |
| `app/` | Optional Windows desktop wrapper. |
| `skill/` | A Claude skill and ChatGPT instructions that teach assistants how to use the tools. |
| `test/` | Offline, smoke, regression and stress suites; see [TESTING.md](TESTING.md). |

## License

MIT. See [LICENSE](LICENSE).
