# Setup

Everything below works on macOS, Linux and Windows. You need a free Cloudflare account. A Gemini API key is optional.

## 1. Install

Install Node.js 20 or newer, then in this folder:

```bash
npm install
npx wrangler whoami     # already logged in? skip the next line
npx wrangler login
```

`wrangler login` opens a browser window to authorize your Cloudflare account. `npm install` may print `npm audit` findings and install-script notices for esbuild and workerd (wrangler's own dependencies); they don't affect setup and need no action.

## 2. Create the database

```bash
npx wrangler d1 create graph-vader
```

Wrangler prints a `[[d1_databases]]` snippet. Copy **only the `database_id`** into `wrangler.toml` (replace `REPLACE_WITH_YOUR_D1_ID`) and keep the existing `binding = "DB"` line; the code expects `DB`. Then create the tables:

```bash
npx wrangler d1 execute graph-vader --remote --file schema.sql
```

## 3. Deploy

```bash
npx wrangler deploy
```

Wrangler prints your worker address, `https://graph-vader.<your-subdomain>.workers.dev` (your subdomain is your Cloudflare account's workers.dev name; copy the whole URL from the deploy output). Check it:

```bash
curl https://graph-vader.<your-subdomain>.workers.dev/health
```

Deploy first so the secrets in the next step attach to an existing worker.

The deploy registers **one cron trigger** (every 15 minutes). It drives everything automatic: the Gemini queue, retries, and the nightly warden at 01:30 / 01:45 UTC. Cloudflare's free plan allows **5 cron triggers per account, shared by all your workers**. If the deploy fails with "Workers Free limit of 5 cron triggers", free one up on another worker (or upgrade); without the trigger the hub still answers queries and accepts pushes, but queued jobs only run when you call `approve`.

`wrangler.toml` also binds the worker to itself (`SELF`) so every queued job runs in a fresh invocation (the free plan allows about 50 outbound calls per invocation). This works on the first deploy. If your account ever rejects it, comment out the `[[services]]` block; the hub then runs jobs in place.

## 4. Set secrets

Generate a random URL key (this is the secret in your connector URL):

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Save the printed value in a password manager first (you need it to build the connector URL), then store it. Wrangler asks for the value; paste it at the prompt:

```bash
npx wrangler secret put URL_KEY
```

In a script, pipe it instead: `printf '%s' "$KEY" | npx wrangler secret put URL_KEY` (same for the secrets below).

Your connector URL is `https://graph-vader.<your-subdomain>.workers.dev/mcp/<URL_KEY>` and your dashboard is `.../ui/<URL_KEY>`. Treat both like passwords.

Optional secrets (each is only asked for by the feature that uses it):

```bash
npx wrangler secret put GEMINI_API_KEY      # Gemini extraction jobs (get a free key at aistudio.google.com)
npx wrangler secret put WARDEN_GEMINI_KEY   # second key for retries and the nightly file audit
npx wrangler secret put CANVAS_TOKEN        # Canvas new-file check and fetching Canvas files by id
```

`WARDEN_GEMINI_KEY` must come from a **separate Google Cloud project** than `GEMINI_API_KEY`, because Gemini quotas are counted per project. If you use Canvas, also set `CANVAS_BASE_URL` in `wrangler.toml` to your school's address (for example `https://myschool.instructure.com`) and deploy again; a token comes from Canvas under Account > Settings > New Access Token. Without `CANVAS_TOKEN` the placeholder address is never used, so you can leave it.

To check a Gemini job end to end, queue a PDF from a host that allows automated downloads (some sites, like w3.org, return 403 to Cloudflare Workers; the job then fails with "could not fetch").

## 5. Connect your assistants

See [CONNECT.md](CONNECT.md) for claude.ai, Claude Code, ChatGPT and other MCP clients, and `skill/` for the Claude skill and ChatGPT instructions.

## 6. Import an existing graphify graph (optional)

If you use graphify-style `graph.json` files for a codebase, import one as a curated layer (an overview, one node per area, the most connected code nodes and document notes):

```bash
GRAPH_VADER_API="https://<your-worker>.workers.dev/api/<URL_KEY>" \
  node scripts/import-graphify.mjs path/to/graph.json myproject "My project" --dry
```

Drop `--dry` to push for real. On Windows PowerShell set `$env:GRAPH_VADER_API` first. With the desktop app running, the variable is not needed.

## 7. Local development

Create the local database once, and give the dev server a throwaway key in a git-ignored `.dev.vars` file:

```bash
npx wrangler d1 execute graph-vader --local --file schema.sql
echo "URL_KEY=devkey-local-test-0001" > .dev.vars
npm run dev                  # worker on http://localhost:8798
```

In a second terminal run the suites (they default to port 8798 and that key):

```bash
node test/smoke.mjs
node test/stress.mjs
```

`bash test/dev.sh` starts the server with that key without a `.dev.vars` file, and `bash test/fresh.sh` wipes the local database and restarts it. See [TESTING.md](TESTING.md). To test the Gemini path locally, put `GEMINI_API_KEY` in your environment (or `.dev.vars`) and pass a public PDF: `node test/smoke.mjs --gemini <pdfUrl>`.

## Windows helpers (optional)

PowerShell scripts wrap the steps above for Windows users and store the URL key encrypted for your Windows account:

| Script | Purpose |
|---|---|
| `scripts\deploy.ps1` | Login check, database, schema, deploy, key; stores the key encrypted (DPAPI) and writes a key-free URL skeleton to `%USERPROFILE%\.graph-vader\connector-url.txt`. |
| `scripts\copy-connector-url.ps1` | Puts the full connector URL (add `-Dashboard` for the dashboard URL) on the clipboard without printing the key. |
| `scripts\set-secrets.ps1` | `-Gemini`, `-Canvas`, `-RotateKey`, with hidden prompts. |
| `scripts\register-task.ps1` | Scheduled tasks for a daily brief notification and optional clustering. |
| `scripts\runner.mjs` | Laptop runner: `brief`, `cluster`, `status`, `open`. |
| `app\install-shortcuts.ps1` | Start menu and desktop shortcuts for the desktop app (Edge app window; key file in `%USERPROFILE%\.graph-vader\`). |

Run them with `powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1`. The key is stored only in `key.dpapi` (encrypted for your Windows account); the URL text files hold `<URL_KEY>` placeholders, so nothing secret is written in plain text.

## Upgrading an existing install

If you deployed before the read-efficiency update, run the migration once, then deploy:

```bash
npx wrangler d1 execute graph-vader --remote --file migrations/0002-read-efficiency.sql
npx wrangler deploy
```

It adds indexes and rebuilds the search index so writes stop scanning whole tables (D1 bills rows read; the free plan allows 5 million a day).

If you deployed before the data-integrity fixes (December 2026), also run:

```bash
npx wrangler d1 execute graph-vader --remote --file migrations/0003-history-index.sql
npx wrangler deploy
```

Older versions could store a sibling node's answer on the original question when a reused key held an unrelated fact. To check whether that happened in your data, list each original whose answer was written in the same push that created its `--` sibling:

```bash
npx wrangler d1 execute graph-vader --remote --command "SELECT substr(n.key,1,instr(n.key,'--')-1) AS original, n.key AS sibling FROM nodes n JOIN state a ON a.k = 'answer:'||substr(n.key,1,instr(n.key,'--')-1) WHERE n.key LIKE '%--%' AND a.updated = n.created"
```

For each row, the original's stored answer belongs to the sibling. Move it to the sibling if the sibling has none, delete it from the original, and set `review:<original>` so the warden re-checks the answer against the source.
