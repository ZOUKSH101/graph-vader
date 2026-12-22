// Regression tests for the 2026-12-17 bug report (GV-01..GV-08; GV-09 is checked with EXPLAIN in run-regress.sh).
// Run against a fresh local hub:  bash test/fresh.sh && node test/regress.mjs
// All data is synthetic and lives in the "regress" graph.
const BASE = process.argv[2] || "http://localhost:8798";
const KEY = process.argv[3] || "devkey-local-test-0001";
const MCP = `${BASE}/mcp/${KEY}`;
let id = 0, pass = 0, fail = 0;
const ok = (name, cond, info = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  · " + info : ""}`); };
async function call(name, args) {
  const r = await fetch(MCP, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }) });
  const d = await r.json();
  if (d.error) throw new Error(`${name}: ${d.error.message}`);
  return { out: d.result.structuredContent, text: d.result.content[0].text, isError: d.result.isError };
}
const push = (sid, title, items, by = "regress-a") => call("push_extract", { graph: "regress", source: { id: sid, title }, items, by });
const node = async (key, reveal = true) => (await call("get_nodes", { keys: [key], reveal })).out.nodes?.find((n) => n.key === key);

// GV-01: a reused key with an unrelated fact makes a sibling; the sibling's answer must not overwrite the original's.
await push("src-a", "Source Alpha", [{ key: "regress/problem-one", type: "question", text: "Calculate the area of a rectangle with length seven and width three.", answer: "21" }]);
await push("src-b", "Source Bravo", [{ key: "regress/problem-one", type: "question", text: "Name the capital city of France on the European continent.", answer: "Paris", status: "open" }]);
const orig = await node("regress/problem-one");
const sibKey = "regress/problem-one--source-bravo";
const sib = await node(sibKey);
ok("GV-01 original keeps its answer", orig?.answer === "21", `answer=${orig?.answer}`);
ok("GV-01 sibling gets its own answer", sib?.answer === "Paris", `answer=${sib?.answer}`);
ok("GV-01 original keeps only its own source", orig?.sources?.map((s) => s.source_id).join() === "src-a", orig?.sources?.map((s) => s.source_id).join());
ok("GV-01 sibling has source B and the status", sib?.sources?.map((s) => s.source_id).join() === "src-b" && sib?.status === "open");
ok("GV-01 original has no status from B", !orig?.status);

// GV-02: same sentence, different number → kept text + conflict; a paraphrase with the same numbers → no conflict.
await push("src-c", "Source Charlie", [{ key: "regress/inflation-rate", type: "fact", text: "Inflation in the synthetic test economy was 5% in 2025 according to the bulletin." }]);
await push("src-d", "Source Delta", [{ key: "regress/inflation-rate", type: "fact", text: "Inflation in the synthetic test economy was 8% in 2025 according to the bulletin." }]);
let inf = await node("regress/inflation-rate");
ok("GV-02 text kept as first written", /5%/.test(inf?.text) && !/8%/.test(inf?.text));
ok("GV-02 contradiction flagged with both values", Array.isArray(inf?.conflict) && inf.conflict.some((c) => /8%/.test(c.text)) && inf.conflict.some((c) => /5%/.test(c.text)), JSON.stringify(inf?.conflict)?.slice(0, 160));
await push("src-e", "Source Echo", [{ key: "regress/inflation-rate", type: "fact", text: "According to the bulletin, inflation in the synthetic test economy was 5% in 2025." }]);
inf = await node("regress/inflation-rate");
ok("GV-02 paraphrase with same numbers adds no conflict", inf?.conflict?.length === 2, `entries=${inf?.conflict?.length}`);
await push("src-f", "Source Foxtrot", [{ key: "regress/sign-fact", type: "formula", text: "The root of the synthetic equation is found from x - 3 = 0 in the worked example." }]);
await push("src-g", "Source Golf", [{ key: "regress/sign-fact", type: "formula", text: "The root of the synthetic equation is found from x + 3 = 0 in the worked example." }]);
ok("GV-02 sign flip flagged", Array.isArray((await node("regress/sign-fact"))?.conflict));

// GV-03: two concurrent pushes create the same new key with different text → neither version is lost.
await Promise.all([
  push("src-h", "Source Hotel", [{ key: "regress/launch-day", type: "fact", text: "Version one says the synthetic launch happens on Monday." }], "surface-a"),
  push("src-i", "Source India", [{ key: "regress/launch-day", type: "fact", text: "Version two says the synthetic launch happens on Friday." }], "surface-b"),
]);
const ld = await node("regress/launch-day");
const hist = (await call("get_nodes", { keys: ["regress/launch-day"], history: true, reveal: false })).out.history || [];
const seen = [ld?.text, ...(ld?.conflict || []).map((c) => c.text), ...hist.map((h) => h.new)].join(" ");
ok("GV-03 both concurrent versions survive", /Monday/.test(seen) && /Friday/.test(seen), `text=${ld?.text?.slice(0, 40)} conflict=${ld?.conflict?.length || 0} history=${hist.length}`);
// concurrent amends: each either applies (with its own history row) or fails with a retryable version conflict
await call("amend", { key: "regress/counter", fix: "Synthetic counter starts here.", by: "seed" });
const am = await Promise.all([1, 2, 3, 4, 5].map((n) => call("amend", { key: "regress/counter", fix: `Synthetic counter edit number ${n} with distinct words ${"x".repeat(n)}.`, by: `surface-${n}` })));
const applied = am.filter((r) => !r.isError).length, conflicts = am.filter((r) => r.isError && /version conflict/.test(r.text)).length;
const cntOut = (await call("get_nodes", { keys: ["regress/counter"], history: true })).out;
const edits = (cntOut.history || []).filter((h) => h.old !== null);
ok("GV-03 amends apply or fail safely", applied + conflicts === 5 && applied >= 1, `applied=${applied} conflicts=${conflicts}`);
ok("GV-03 one history row per applied amend", edits.length === applied, `edit rows=${edits.length} ver=${cntOut.nodes[0].ver}`);
ok("GV-03 history chain is unbroken", edits.every((h, i) => i === 0 || h.old === edits[i - 1].new));

// GV-04: answers only with reveal: true (query, get_state).
await push("src-j", "Source Juliet", [{ key: "regress/triangle-area", type: "question", text: "Geometry quiz: find the area of a synthetic triangle with base 10 and height 4.", answer: "UNIQUE-ANSWER-7731" }]);
const quiz = await call("query", { q: "geometry quiz questions without answers", graph: "regress", k: 5 });
ok("GV-04 'without answers' does not reveal", !quiz.text.includes("UNIQUE-ANSWER-7731"));
const askAns = await call("query", { q: "what is the answer to the triangle area question", graph: "regress" });
ok("GV-04 asking in words alone does not reveal", !askAns.text.includes("UNIQUE-ANSWER-7731"));
const rev = await call("query", { q: "triangle area question", graph: "regress", reveal: true });
ok("GV-04 reveal: true shows it", rev.text.includes("UNIQUE-ANSWER-7731"));
const st = await call("get_state", { prefix: "answer:regress/" });
ok("GV-04 get_state hides answers", !JSON.stringify(st.out).includes("UNIQUE-ANSWER-7731"));
ok("GV-04 get_state reveal: true shows them", JSON.stringify((await call("get_state", { prefix: "answer:regress/", reveal: true })).out).includes("UNIQUE-ANSWER-7731"));

// GV-05: same text, different status from two surfaces → no conflict.
await call("amend", { key: "regress/triangle-area", fix: "Geometry quiz: find the area of a synthetic triangle with base 10 and height 4.", status: "attempted", by: "surface-a" });
const r5 = await call("amend", { key: "regress/triangle-area", fix: "Geometry quiz: find the area of a synthetic triangle with base 10 and height 4.", status: "done", by: "surface-b" });
const t5 = await node("regress/triangle-area", false);
ok("GV-05 status change is not a conflict", !r5.out.conflict && !t5?.conflict && t5?.status === "done", `conflict=${JSON.stringify(t5?.conflict)} status=${t5?.status}`);

// GV-06: warden review flag shows on get_nodes.
await call("set_state", { k: "review:regress/triangle-area", v: "warden thinks the height is 5", by: "warden" });
// The node has a hidden answer, so without reveal the flag is announced but not quoted (it could contain the answer).
const flag = async (reveal) => (await node("regress/triangle-area", reveal))?.warden_review || "";
ok("GV-06 get_nodes shows the review flag", /height is 5/.test(await flag(true)) && /reveal: true/.test(await flag(false)));
const st5 = await call("amend", { key: "regress/triangle-area", fix: "Geometry quiz: find the area of a synthetic triangle with base 10 and height 4.", status: "open", by: "surface-a" });
ok("GV-06 a status-only amend keeps the review flag", /height is 5/.test(await flag(true)), st5.out.status);

// GV-07: a processed source returns already_in_graph, but refresh: true re-queues it.
await push("src-k", "Source Kilo", [{ key: "regress/kilo-fact", type: "fact", text: "Synthetic kilo fact for revision testing." }]);
const r7a = await call("request_job", { graph: "regress", source: { id: "src-k", title: "Source Kilo", url: "https://example.invalid/kilo.pdf" }, by: "regress-a" });
ok("GV-07 unchanged source is deduplicated", r7a.out.status === "already_in_graph", r7a.out.status);
const r7b = await call("request_job", { graph: "regress", refresh: true, source: { id: "src-k", title: "Source Kilo", url: "https://example.invalid/kilo.pdf" }, by: "regress-a" });
ok("GV-07 refresh: true queues a re-index", r7b.out.status !== "already_in_graph" && !!r7b.out.id, r7b.out.status);
if (r7b.out.id) await call("skip", { ids: [r7b.out.id], drop: true, by: "regress-a" });

// GV-08: replaying the same push keeps the count at the distinct number of nodes (checked via list_sources + ledger in the shell script).
await push("src-l", "Source Lima", [{ key: "regress/lima-fact", type: "fact", text: "Synthetic lima fact." }]);
await push("src-l", "Source Lima", [{ key: "regress/lima-fact", type: "fact", text: "Synthetic lima fact." }]);
const ls = (await call("list_sources", { graph: "regress" })).out.sources.find((s) => s.id === "src-l");
ok("GV-08 replay keeps one item per source", ls?.items === 1, `items=${ls?.items}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
