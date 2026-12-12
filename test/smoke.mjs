// End-to-end test against a running Graph Vader worker (default: wrangler dev on :8798 with URL_KEY=devkey-local-test-0001).
// Usage: node test/smoke.mjs [baseUrl] [urlKey] [--gemini <pdfUrl>]
import { readFileSync } from "node:fs";
const BASE = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "http://localhost:8798";
const KEY = process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : "devkey-local-test-0001";
const gi = process.argv.indexOf("--gemini");
const GEMINI_URL = gi > 0 ? process.argv[gi + 1] : null;
const MCP = `${BASE}/mcp/${KEY}`;
let id = 0, pass = 0, fail = 0;
const results = [];
const ok = (name, cond, info = "") => { (cond ? pass++ : fail++); results.push(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  · " + info : ""}`); };
async function rpc(method, params, ua = "Claude-User/1.0") {
  const t = performance.now();
  const r = await fetch(MCP, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": ua }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const d = await r.json();
  return { d, ms: Math.round(performance.now() - t) };
}
async function call(name, args, ua) {
  const { d, ms } = await rpc("tools/call", { name, arguments: args }, ua);
  if (d.error) throw new Error(`${name}: ${d.error.message}`);
  return { out: d.result.structuredContent, text: d.result.content[0].text, isError: d.result.isError, ms };
}
const norm = (s) => String(s).replace(/\\[,;! ]|\s+/g, "").toLowerCase();

// 0. auth
ok("wrong key → 404", (await fetch(`${BASE}/mcp/nope`, { method: "POST", body: "{}" })).status === 404);
ok("ui without key → 404", (await fetch(`${BASE}/ui/nope`)).status === 404);
// 1. handshake
const init = await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "smoke" } });
ok("initialize", init.d.result?.serverInfo?.name === "graph-vader", `${init.ms} ms`);
const tl = await rpc("tools/list", {});
const names = tl.d.result.tools.map((t) => t.name);
ok("tools/list has 12 tools", names.length === 12, names.join(","));
// 2. push sample course extracts
const P = JSON.parse(readFileSync(new URL("./fixtures/course.json", import.meta.url), "utf8"));
const pushes = [];
for (const e of P.extracts) pushes.push(await call("push_extract", { graph: "math101", source: { id: String(e.source.canvas_file_id), title: e.source.title }, items: e.items, by: "claude-chat" }));
ok("push lectures 1 + 2", pushes.every((p) => !p.isError), pushes.map((p) => `+${p.out.added} new, ${p.out.linked} linked, ${p.out.stubs} stubs, ${p.ms} ms`).join(" | "));
for (const a of P.amends) await call("amend", { ...a, graph: "math101", by: "claude-chat" });
const before = (await call("list_graphs", {})).out.graphs.reduce((s, g) => s + g.nodes, 0);
const re = await call("push_extract", { graph: "math101", source: { id: "1002", title: "Lecture 2" }, items: P.extracts[1].items, by: "claude-chat" });
const after = (await call("list_graphs", {})).out.graphs.reduce((s, g) => s + g.nodes, 0);
ok("re-push lecture 2 adds 0 nodes", after === before && re.out.added === 0, `${before} → ${after}, linked ${re.out.linked}`);
// 3. accuracy on 3 sample questions
let tok = 0, facts = 0, total = 0;
for (const q of P.queries) {
  const r = await call("query", { q: q.q, graph: "math101", by: "claude-chat" });
  const n = norm(r.text);
  const hit = q.checks.map((c) => c.split("|").some((alt) => n.includes(norm(alt))));
  facts += hit.filter(Boolean).length; total += hit.length;
  const t = Math.ceil(r.text.length / 4) + Math.ceil(q.q.length / 4) + 60; tok += t;
  const need = Math.ceil(hit.length * 0.6);
  ok(`query: ${q.q.slice(0, 44)}…`, hit.filter(Boolean).length >= need, `${hit.filter(Boolean).length}/${hit.length} facts · ≈${t} tokens · ${r.ms} ms`);
}
results.push(`INFO  3 questions: ${facts}/${total} facts, ≈${tok} tokens vs ${P.current_cost_tokens} for re-reading the files`);
// 4. general context + a second provider (ChatGPT user agent)
const G = JSON.parse(readFileSync(new URL("./fixtures/launch.json", import.meta.url), "utf8"));
const gp = await call("push_extract", { ...G.extract, by: "claude-chat" });
ok("push launch plan", !gp.isError, `+${gp.out.added}`);
await call("amend", { key: "q3-launch/launch-date", fix: "Launch Oct 14 (was Oct 7); moved for vendor delay", why: "vendor delay", by: "claude-chat" });
const gq = await call("query", { q: "When is the launch and why did it move?", by: "chatgpt" }, "openai-mcp/1.0 ChatGPT");
ok("ChatGPT query sees the amended date", /oct 14/i.test(gq.text) && /vendor/i.test(gq.text), `${gq.ms} ms`);
const hist = await call("get_nodes", { keys: ["q3-launch/launch-date"], history: true });
ok("amend kept history", (hist.out.history || []).length >= 1 && /oct 7/i.test(hist.out.history[0].old || ""));
// 5. jobs, brief, approvals
const jobUrl = GEMINI_URL || "https://example.invalid/vendor-contract.pdf";
const j1 = await call("request_job", { kind: "gemini_extract", graph: "q3-launch", source: { id: "vendor-contract", title: "vendor-contract.pdf", url: jobUrl }, note: "scanned, no model has read it", by: "other-app" });
ok("request_job queued (Gemini auto-runs)", j1.out.status === "approved", j1.out.id);
const j1b = await call("request_job", { kind: "gemini_extract", graph: "q3-launch", source: { id: "vendor-contract", title: "vendor-contract.pdf", url: jobUrl }, by: "other-app" });
ok("duplicate request reuses the job", j1b.out.id === j1.out.id);
const j2 = await call("request_job", { kind: "new_graph", graph: "math202/fourier", source: { id: "math202/fourier", title: "New topic" }, by: "duet" });
ok("new_graph is created right away", j2.out.status === "done", JSON.stringify(j2.out));
const j3 = await call("request_job", { kind: "claude_extract", graph: "q3-launch", source: { id: "claude-file", title: "slides.pptx" }, by: "duet" });
ok("Claude job waits for the user's OK", j3.out.status === "pending", j3.out.note);
await call("set_state", { k: "limits", v: { session: "12%", week: "38%", session_resets: "14:30", week_resets: "Mon" }, by: "runner" });
const br = await call("get_brief", { by: "duet" });
ok("brief: only the Claude job needs OK, auto-run work not mentioned, limits", br.out.pending.length === 1 && br.out.pending[0].kind === "claude_extract" && !/Gemini queue/.test(br.text) && /Session 12%/.test(br.text), br.text.split("\n").length + " lines");
results.push("INFO  brief:\n" + br.text.split("\n").map((l) => "      " + l).join("\n"));
await call("skip", { ids: [j3.out.id], by: "duet" });
const br2 = await call("get_brief", { mark_seen: true, by: "duet" });
ok("skipped job hidden until tomorrow", br2.out.pending.length === 0);
const ap2 = await call("approve", { ids: [j3.out.id], by: "duet" });
ok("approving a Claude job puts it on the Claude to-do", ap2.out.results[0]?.status === "approved");
const ap = await call("approve", { ids: [j1.out.id], by: "other-app" });
const r1 = ap.out.results[0];
if (GEMINI_URL) {
  ok("Gemini job ran", r1?.status === "done", JSON.stringify(r1));
  const vq = await call("query", { q: "contract penalty for late delivery", graph: "q3-launch", by: "claude-code" });
  ok("query finds Gemini-extracted terms", /penalt/i.test(vq.text), `${vq.ms} ms`);
  results.push("INFO  vendor query:\n" + vq.text.split("\n").slice(0, 8).map((l) => "      " + l).join("\n"));
  const again = await call("request_job", { kind: "gemini_extract", graph: "q3-launch", source: { id: "vendor-contract", title: "vendor-contract.pdf", url: jobUrl }, by: "other-app" });
  ok("processed source is not queued again", again.out.status === "already_in_graph");
} else {
  ok("job without Gemini key fails cleanly and stays retryable", r1?.status === "failed", r1?.error);
}
// 6. dashboard API
const ex = await (await fetch(`${BASE}/api/${KEY}/export`)).json();
ok("export for dashboard", ex.nodes.length > 20 && ex.edges.length > 15, `${ex.nodes.length} nodes, ${ex.edges.length} edges`);
const ev = await (await fetch(`${BASE}/api/${KEY}/events`)).json();
ok("activity shows several surfaces", ev.last_touched.length >= 4, ev.last_touched.map((t) => t.by).join(", "));
const ui = await fetch(`${BASE}/ui/${KEY}`);
ok("dashboard page served", ui.status === 200 && (await ui.text()).includes("Graph Vader"));
const lat = [];
for (let i = 0; i < 10; i++) lat.push((await call("query", { q: "chain rule derivative", graph: "math101" })).ms);
lat.sort((a, b) => a - b);
results.push(`INFO  query latency (local): p50 ${lat[5]} ms, max ${lat[9]} ms`);
console.log(results.join("\n"));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
