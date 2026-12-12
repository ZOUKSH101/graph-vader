# Connecting each assistant

Your connector URL looks like `https://<your-worker>.workers.dev/mcp/<URL_KEY>`. The `URL_KEY` is the secret you set with `npx wrangler secret put URL_KEY`. Treat the whole URL like a password: anyone who has it can read and write your graph. Never commit it.

Any MCP client that supports remote "Streamable HTTP" servers without OAuth can connect. The server speaks stateless JSON-RPC over `POST`.

## claude.ai (Claude chat and Projects)
1. Settings > Connectors > Add custom connector. Name: `Graph Vader`. URL: your connector URL. No OAuth.
2. Optional: install the skill in `skill/graph-vader/` (zip the folder and upload it under Settings > Capabilities > Skills), or paste this into your Project instructions:

> **Graph Vader (shared memory).** Before fetching documents or re-deriving context, call `query` with `graph: "<project or course>"`, for example `math101`. After you process a new file, call `push_extract` with only what is worth keeping: questions, formulas, definitions, decisions and their page numbers. Use one item per concept, with key `<graph>/<topic>/<slug>`, and reuse existing keys. When I correct you or you notice something missed, call `amend` right away. When I make a slip worth remembering, `amend` a node `<graph>/slip-<slug>` of type `slip`. For scanned files no chat has opened, call `request_job` with a file URL. Answers go in the item's `answer` field, never in its text; the server hides them unless someone asks for the answer. When I finish a question, `amend` it with `status: "done"`. When we stop, `amend` `<graph>/session/<topic>` (type `progress`) with where we left off. If a query says the source check is stale, list the files once, compare with `list_sources`, `request_job` any new file, then `set_state` `checked:<graph>`. Always pass `by: "claude-chat"`.

## Claude Code
```bash
claude mcp add --transport http graph-vader "https://<your-worker>.workers.dev/mcp/<URL_KEY>" --scope user
```
Then, optionally, in a project's `CLAUDE.md`:
> Query Graph Vader (`query`, graph `<project>`) before reading many files for context; `push_extract` decisions and conventions you discover; pass `by: "claude-code"`.

To install the skill for Claude Code, copy `skill/graph-vader/` to `~/.claude/skills/graph-vader/`.

## ChatGPT
Settings > Connectors > Advanced > Developer mode, then Create connector. URL: your connector URL. Authentication: none. Then, in a GPT or Project, paste the text in `skill/chatgpt-instructions.md`.

## Any other MCP client
Point it at the connector URL (HTTP transport, no auth header). Tell the assistant, in its instructions, to call `query` before re-reading documents, `push_extract` after processing new material, `amend` for corrections, and to pass `by: "<its own name>"`. If it manages a calendar or inbox, you can have it call `get_brief` (with `mark_seen: true`) for a daily summary and `approve` / `skip` for pending jobs, and store deadlines with `set_state` under keys like `deadline/<project>/<item>`.

## Gemini
No client setup. The worker calls Gemini itself when a job runs (needs the `GEMINI_API_KEY` secret).

## Dashboard
`https://<your-worker>.workers.dev/ui/<URL_KEY>`, or on Windows `node scripts/runner.mjs open` after running `scripts\deploy.ps1`, or the optional desktop app in `app/`.
