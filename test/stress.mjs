// Scale, protocol, concurrency and input-safety checks against a running hub.
// Usage: node test/stress.mjs [baseUrl] [urlKey]
import { readFileSync, writeFileSync } from "node:fs";
const BASE = process.argv[2] || "http://localhost:8798";
const KEY = process.argv[3] || "devkey-local-test-0001";
const MCP = `${BASE}/mcp/${KEY}`;
let id = 0, pass = 0, fail = 0;
const out = [];
const ok = (n, c, i = "") => { c ? pass++ : fail++; out.push(`${c ? "PASS" : "FAIL"}  ${n}${i ? "  · " + i : ""}`); };
const post = (body, url = MCP) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
async function call(name, args) {
  const t = performance.now();
  const d = await (await post({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })).json();
  return { r: d.result?.structuredContent, text: d.result?.content?.[0]?.text, isError: d.result?.isError, err: d.error, ms: Math.round(performance.now() - t) };
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

// 1. protocol edge cases
const batch = await (await post([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }])).json();
ok("batch request returns replies only for requests", Array.isArray(batch) && batch.length === 2);
ok("notification-only request → 202", (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status === 202);
ok("malformed JSON → 400 parse error", (await post("{not json")).status === 400);
ok("GET on MCP endpoint → 405", (await fetch(MCP)).status === 405);
const unk = await (await post({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "nope", arguments: {} } })).json();
ok("unknown tool → JSON-RPC error", unk.error?.code === -32602);
const um = await (await post({ jsonrpc: "2.0", id: 10, method: "resources/list" })).json();
ok("unknown method → -32601", um.error?.code === -32601);
const miss = await call("push_extract", { source: { id: "x" } });
ok("missing items → tool error, not a crash", miss.isError === true, miss.text);

// 2. input safety
const weird = await call("push_extract", { graph: "Safety Test", source: { id: "weird" }, items: [{ key: "  Weird KEY with spaces!!/and*stars ", type: "fact", text: "x".repeat(5000) }, { key: "'; DROP TABLE nodes; --", type: "fact", text: "injection attempt" }] });
ok("keys with spaces are rejected with a clear error", weird.isError && /invalid key/.test(weird.text), weird.text?.slice(0, 90));
const sql = await call("push_extract", { graph: "safety-test", source: { id: "sql" }, items: [{ key: "safety-test/drop-table-nodes", type: "fact", text: "'; DROP TABLE nodes; -- stored as plain text" }, { key: "safety-test/long", type: "fact", text: "x".repeat(5000) }] });
ok("SQL-looking text stored as data, long text clipped", !sql.isError && sql.r.added === 2);
const inj = await call("query", { q: "\"); DROP TABLE nodes; -- AND OR NEAR(* ^", k: 3 });
ok("hostile FTS query does not crash", !inj.err, inj.isError ? inj.text : "ok");
const still = await call("list_graphs", {});
ok("tables intact after injection attempts", !still.isError && still.r.graphs.length >= 1);

// 3. concurrency: 25 parallel pushes with overlapping keys
const par = await Promise.all(Array.from({ length: 25 }, (_, i) => call("push_extract", { graph: "concurrency", source: { id: "c" + i, title: "chunk " + i }, items: Array.from({ length: 8 }, (_, j) => ({ key: `concurrency/k${(i + j) % 20}`, type: "fact", text: `fact number ${(i + j) % 20}` })) })));
const cg = (await call("list_graphs", {})).r.graphs.find((g) => g.graph === "concurrency");
ok("25 parallel overlapping pushes → exactly 20 nodes", cg?.nodes === 20 && par.every((p) => !p.isError), `${cg?.nodes} nodes, p50 ${pct(par.map((p) => p.ms), .5)} ms`);

// 4. scale: import a synthetic 1,500-node graph (stands in for a big graphify import)
const A = ["router", "cache", "parser", "scheduler", "tokenizer", "renderer", "indexer", "gateway", "queue", "planner", "encoder", "validator"];
const B = ["latency", "retry", "timeout", "schema", "budget", "pipeline", "snapshot", "fallback", "quota", "checksum", "window", "buffer", "cursor", "shard", "lease"];
const N = 1500;
const keyAt = (i) => `bigproject/${A[i % A.length]}-${B[(i * 7) % B.length]}-${i}`;
const items = Array.from({ length: N }, (_, i) => ({ key: keyAt(i), type: ["function", "class", "document", "decision"][i % 4], text: `The ${A[i % A.length]} component handles ${B[(i * 7) % B.length]} for module ${i % 97} (src/${A[i % A.length]}/file${i % 31}.js)`, links: [keyAt((i * 13 + 1) % N), keyAt((i * 29 + 5) % N)].filter((k) => k !== keyAt(i)) }));
const t0 = performance.now(); const pushMs = [];
for (let i = 0; i < items.length; i += 60) { const r = await call("push_extract", { graph: "bigproject", source: { id: "synthetic-graph", title: "synthetic graph.json" }, items: items.slice(i, i + 60), by: "stress" }); pushMs.push(r.ms); if (r.isError) { ok("bulk import", false, r.text); break; } }
const importS = ((performance.now() - t0) / 1000).toFixed(1);
const lg = (await call("list_graphs", {})).r.graphs.find((g) => g.graph === "bigproject");
ok("import 1,500-node graph", lg && lg.nodes >= 1400, `${lg?.nodes} nodes in ${importS}s (${pushMs.length} batches, p50 ${pct(pushMs, .5)} ms/batch)`);
ok("over-cap graph flagged for splitting", !!lg?.note, lg?.note);
const qs = ["router latency retry", "cache schema", "parser timeout", "scheduler budget", "tokenizer pipeline", "renderer snapshot", "gateway quota", "queue checksum"];
const qms = [], hits = [];
for (const q of qs) { const r = await call("query", { q, graph: "bigproject", k: 5 }); qms.push(r.ms); hits.push(r.r?.nodes?.length || 0); }
ok("queries on the big graph return results", hits.every((h) => h > 0), `nodes per query ${hits.join(",")}`);
out.push(`INFO  query latency on 1.5k-node graph (local): p50 ${pct(qms, .5)} ms, p90 ${pct(qms, .9)} ms`);
const te = performance.now(); const ex = await (await fetch(`${BASE}/api/${KEY}/export?graph=bigproject`)).text();
out.push(`INFO  export of 1.5k-node graph: ${(ex.length / 1024).toFixed(0)} KB in ${Math.round(performance.now() - te)} ms`);

console.log(out.join("\n"));
console.log(`\n${pass} passed, ${fail} failed`);
writeFileSync(new URL("./stress-result.txt", import.meta.url), out.join("\n") + `\n\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
