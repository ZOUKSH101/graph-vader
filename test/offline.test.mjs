// Offline tests: the real worker code on an in-memory database, with fake Gemini and Canvas. No network, no keys.
// Run: npm run test:offline   (Node 22+)
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { makeDB } from "./d1.mjs";

const dir = mkdtempSync(join(tmpdir(), "graph-vader-test-"));
const file = process.env.WORKER ? pathToFileURL(process.env.WORKER) : new URL("../src/worker.js", import.meta.url);
writeFileSync(join(dir, "ui.mjs"), "export const uiPage = () => '';");
writeFileSync(join(dir, "worker.mjs"), readFileSync(file, "utf8").replace('"./ui.js"', '"./ui.mjs"'));
const { default: worker, splitAnswer, sameAnswer, numbersDiffer, salvageItems, docTag, docSig } = await import(pathToFileURL(join(dir, "worker.mjs")).href);

const KEY = "k".repeat(30), realTimeout = globalThis.setTimeout;
let env, id = 0;
const fresh = (extra = {}) => { env = { DB: makeDB(new URL("../schema.sql", import.meta.url)), URL_KEY: KEY, GEMINI_MODELS: "one,two", CANVAS_BASE_URL: "https://canvas.test", ...extra }; };
beforeEach(() => { fresh(); globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, 0, ...a); });
const post = async (path, body) => (await worker.fetch(new Request(`https://hub.test${path}`, { method: "POST", body: JSON.stringify(body) }), env)).json();
const call = async (name, args = {}) => { const d = await post(`/mcp/${KEY}`, { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }); return { out: d.result?.structuredContent, text: d.result?.content?.[0]?.text ?? "", isError: !!(d.result?.isError || d.error) }; };
const api = (op, body = {}) => post(`/api/${KEY}/${op}`, body);
const push = (sid, title, items, by = "chat-a", graph = "t") => call("push_extract", { graph, source: { id: sid, title }, items, by });
const node = async (key, extra = {}) => (await call("get_nodes", { keys: [key], ...extra })).out?.nodes?.[0];
const history = async (key, reveal) => (await call("get_nodes", { keys: [key], history: true, reveal })).out.history || [];
const sql = (q, ...a) => env.DB.raw.prepare(q).all(...a);
const web = (gemini, extra = () => null) => async (u, init = {}) => {
  const s = String(u);
  if (s.includes("/upload/")) return new Response("{}", { headers: { "x-goog-upload-url": "https://up.test/x" } });
  if (s.startsWith("https://up.test")) return Response.json({ file: { name: "files/1", uri: "u", state: "ACTIVE" } });
  if (s.includes(":generateContent")) return gemini(s.match(/models\/(\w+)/)[1], init);
  if (init.method === "DELETE") return new Response("{}");
  return extra(s) || new Response("PDF of " + s, { headers: { "content-type": "application/pdf" } });
};
const say = (v, finishReason = "STOP") => Response.json({ candidates: [{ content: { parts: [{ text: typeof v === "string" ? v : JSON.stringify(v) }] }, finishReason }], usageMetadata: {} });
const ask = (sid, extra = {}, graph = "t") => call("request_job", { graph, source: { id: sid, title: "Doc " + sid, url: `https://x.test/${sid}.pdf`, ...extra }, by: "chat-a" });

test("only clear answer markers in questions are split off; prose stays whole", () => {
  for (const s of ["Solve it with undetermined coefficients, ansatz y = Ae^{2x}", "Slip: used r sin(phi), correct is rho cos(phi)", "Covers complexity, correctness, scalability", "When he pastes code, answer only that part", "Theorem 3. Correct for n >= 2"]) {
    assert.equal(splitAnswer(s, null, "question").text, s); assert.equal(splitAnswer(s, null, "trap").text, s);
  }
  assert.deepEqual(splitAnswer("Which plane is parallel? Answer: z = 4", null, "mcq"), { text: "Which plane is parallel?", answer: "z = 4" });
  assert.deepEqual(splitAnswer("Find the area; answer 21", null, "question"), { text: "Find the area", answer: "21" });
  assert.deepEqual(splitAnswer("Pick one. The correct answer is B", null, "question"), { text: "Pick one.", answer: "B" });
  assert.deepEqual(splitAnswer("Bound for r; answer: 4", "4 since r <= 4", "question"), { text: "Bound for r", answer: "4 since r <= 4" });
  assert.equal(splitAnswer("Fact; answer: 4", null, "fact").answer, null);
});

test("same answer or not", () => {
  assert.ok(sameAnswer("21", "21, since 7*3")); assert.ok(sameAnswer("Yes.", "yes"));
  assert.ok(!sameAnswer("4pi", "4pi/3")); assert.ok(!sameAnswer("x", "x + 1")); assert.ok(!sameAnswer("1", "12"));
});

test("the same number written another way is not a contradiction", () => {
  assert.ok(!numbersDiffer("Budget 40k, 15k for ads", "Budget 40,000, 15,000 for ads")); assert.ok(!numbersDiffer("at 300 K", "at 300 kelvin")); assert.ok(!numbersDiffer("1,250,000 users", "1250000 users"));
  assert.ok(numbersDiffer("Budget 40k", "Budget 45,000")); assert.ok(numbersDiffer("x <= 4", "x < 4")); assert.ok(numbersDiffer("1.5 kg", "1.5 mg"));
});

test("a label, a section tail or the marks written another way are not a contradiction", () => {
  for (const [a, b] of [
    ["Q1.4: Which sort is stable? (A) Heap (B) Merge (§13.1)", "4. Which sort is stable? (A) Heap (B) Merge (§Activity 1)"], ["Q2. 1. Find the mean of 3, 5 and 10 (3 marks)", "Q2 #1: Find the mean of 3, 5 and 10"],
    ["5- Is x ≤ 4 needed?", "Q5: Is x <= 4 needed?"], ["Exercise 3.41: sketch 10² + x₁ on pages 2–3", "3.41) sketch 10^2 + x_1 on pages 2-3"], ["Final F25 Q3: add 7 and 8", "3) add 7 and 8"], ["Q1(c)(ii): add 7 and 8", "add 7 and 8"], ["Q4: count 20 a and 11 b: (1) Draw the tree. (2) Find f(3)", "Q4: count 20 a and 11 b, draw the tree and find f(3)"],
    ["Rent rose 8% in 2022 · Rent rose 24% in 2023", "Rent rose 8% in 2022"], ["Two dice give 36 outcomes. · Problem 2.8: list the points of A", "Problem 2.8: list the points of A"],
  ]) assert.ok(!numbersDiffer(a, b), a + " | " + b);
  for (const [a, b] of [
    ["Exercise 3.41: sketch it", "Exercise 3.42: sketch it"], ["40 apples are left", "45 apples are left"], ["3.5 kg of salt", "3.6 kg of salt"], ["5 - x = 3", "6 - x = 3"], ["Q4: solve 3x = 9", "4. solve 3x = 12"],
    ["Quiz 1 is worth 10 marks", "Quiz 1 is worth 15 marks"], ["It covers chapters 1, 2 and 3", "It covers chapters 1 and 2"], ["Rent rose 8% in 2022 · Rent rose 24% in 2023", "Rent rose 9% in 2022"], ["10² steps", "10³ steps"],
  ]) assert.ok(numbersDiffer(a, b), a + " | " + b);
  // A question and its answer key: leaving a number out is fine, giving another one is not.
  assert.ok(!numbersDiffer("Q5: run it on the given 5-vertex graph from node 1", "Q5: run it on the given graph from node 1", true)); assert.ok(numbersDiffer("Q5: run it from node 1", "Q5: run it from node 2", true));
});

test("an answer key joins its question paper without conflict flags, and brings its answers", async () => {
  fresh();
  await push("1", "Midterm F25.pdf", [{ key: "t/midterm-f25-1-4", type: "mcq", text: "Q1.4: Which of these four sorts is stable? (A) Heap (B) Merge (C) Quick (3 marks) (§Q1)", answer: "C" }, { key: "t/midterm-f25-2", type: "question", text: "Q2: run Floyd-Warshall on the given 5-vertex graph and draw all the matrices (§Q2)", answer: "guess" }, { key: "t/midterm-f25-map", type: "map", text: "Midterm map: 2 questions on 3 pages" }], "gemini");
  await push("2", "Midterm F25 Solutions.pdf", [{ key: "t/midterm-f25-1-4", type: "mcq", text: "4. Which of these four sorts is stable? (A) Heap (B) Merge (C) Quick (§Question 1)", answer: "B" }, { key: "t/midterm-f25-2", type: "question", text: "Q2 #1: run Floyd-Warshall on the given graph and draw all the matrices (§2)", answer: "D5 = ..." }, { key: "t/midterm-f25-map", type: "map", text: "Midterm map: 2 questions on 7 pages" }], "gemini");
  assert.deepEqual(sql("SELECT k FROM state WHERE k LIKE 'conflict:%'"), []);
  assert.deepEqual(sql("SELECT v FROM state WHERE k LIKE 'answer:%' ORDER BY k").map((r) => r.v), ["B", "D5 = ..."]);
  assert.equal(sql("SELECT COUNT(*) n FROM nodes")[0].n, 3);
  await push("3", "Midterm F24.pdf", [{ key: "t/midterm-f24-map", type: "map", text: "Midterm map: 2 questions on 3 pages" }], "gemini"); // reads the same, but it is another paper's map
  assert.deepEqual(sql("SELECT k FROM state WHERE k LIKE 'alias:%'"), []); assert.ok((await node("t/midterm-f24-map")).text);
});

test("the fuller wording of the same question takes over, never a shorter one or another paper's", async () => {
  fresh();
  const short = "1. A recurrence relation describes: (c) the running time in terms of smaller inputs (§Q1)", full = "Q1 1. A recurrence relation describes: (a) the input size (b) an iterative algorithm (c) the running time in terms of smaller inputs (d) the probability of failing (§1)";
  await push("1", "Quiz 1 F25 sol.pdf", [{ key: "t/quiz1-f25-1", type: "mcq", text: short, answer: "c" }, { key: "t/quiz1-f25-2", type: "question", text: "Q2: find the maximum of a list" }], "gemini");
  await push("2", "Quiz 1 F25.pdf", [{ key: "t/quiz1-f25-1", type: "mcq", text: full, answer: "c) the running time" }, { key: "t/quiz1-f25-2", type: "question", text: "Q2: find the maximum of a list. (a) Write the recurrence of your divide and conquer algorithm. (b) Solve it with the master theorem. (c) Compare it with a loop." }], "gemini");
  assert.equal((await node("t/quiz1-f25-1")).text, full); assert.match((await node("t/quiz1-f25-2")).text, /master theorem/);
  assert.equal(sql("SELECT COUNT(*) n FROM nodes")[0].n, 2); assert.equal(sql("SELECT old FROM history WHERE why LIKE 'fuller%' AND key = 't/quiz1-f25-1'")[0].old, short);
  assert.equal(sql("SELECT COUNT(*) n FROM nodes_fts WHERE nodes_fts MATCH 'probability'")[0].n, 1); // and search finds the new words
  await push("1", "Quiz 1 F25 sol.pdf", [{ key: "t/quiz1-f25-1", type: "mcq", text: short }], "gemini"); assert.equal((await node("t/quiz1-f25-1")).text, full);
  await push("3", "Quiz 1 F24.pdf", [{ key: "t/quiz1-f25-2", type: "question", text: "Q2: find the maximum of a list. Then find the minimum, the median and the mode as well, and sort it." }], "gemini"); assert.doesNotMatch((await node("t/quiz1-f25-2")).text, /median/);
  await call("amend", { key: "t/quiz1-f25-2", fix: "Q2: find the maximum of a list", why: "the parts were wrong", by: "chat-a" }); // a correction by a person or a chat is not undone by the next read
  await push("2", "Quiz 1 F25.pdf", [{ key: "t/quiz1-f25-2", type: "question", text: "Q2: find the maximum of a list. (a) Write the recurrence of your divide and conquer algorithm. (b) Solve it with the master theorem." }], "gemini");
  assert.equal((await node("t/quiz1-f25-2")).text, "Q2: find the maximum of a list");
});

test("a trap keeps its prevention rule visible in search", async () => {
  await push("s1", "Chat", [{ key: "t/trap-rows", type: "trap", text: "Read the same row (got 8 one row early, correct 9). Prevention: only read the previous row." }]);
  assert.match((await call("query", { q: "trap rows", graph: "t" })).text, /Prevention: only read the previous row/);
});

test("new facts about a long note are findable, never history-only", async () => {
  const long = "Norton equivalent: any linear two-terminal network can be replaced by a current source in parallel with a resistor. The current is the short-circuit current and the resistance is found with independent sources off.";
  await push("s1", "Lecture 7", [{ key: "t/norton", type: "definition", text: long }]);
  await push("s2", "Lecture 8", [{ key: "t/norton", type: "definition", text: "Norton equivalent of a linear network. For dependent sources attach a 1 A test source and compute Rn from its voltage." }]);
  const n = await node("t/norton");
  assert.ok(n.text.startsWith(long)); assert.match(n.text, /1 A test source/);
  // A full note hands further facts to a linked node instead.
  await push("s3", "Lecture 9", [{ key: "t/norton", type: "definition", text: `Norton equivalent, more: ${"phasor impedance frequency transfer maximum power matching bridge delta wye ".repeat(9)}` }]);
  assert.match((await call("query", { q: "phasor impedance maximum power matching", graph: "t" })).text, /phasor impedance/);
});

test("a different question under a taken key gets its own node; a re-read of the same file does not", async () => {
  const q1 = "Question 3: find the volume of the solid between the paraboloid and the plane, using cylindrical coordinates and the given bounds.";
  await push("exam-a", "Exam A", [{ key: "t/3", type: "question", text: q1, answer: "8pi" }]);
  await push("exam-b", "Exam B", [{ key: "t/3", type: "question", text: "Question 3: find the flux through the closed surface of the solid between the sphere and the cone, using the divergence theorem.", answer: "0" }]);
  assert.equal((await node("t/3", { reveal: true })).answer, "8pi");
  assert.equal((await node("t/3--exam-b", { reveal: true })).answer, "0");
  await push("exam-a", "Exam A", [{ key: "t/3", type: "question", text: "Q3: volume between plane and paraboloid; cylindrical coordinates; bounds as given; show the setup clearly in steps." }]);
  assert.equal(sql("SELECT COUNT(*) n FROM nodes WHERE key LIKE 't/3%'")[0].n, 2);
  // A placeholder that something linked to earlier takes the text instead of swallowing it.
  await push("s1", "Notes", [{ key: "t/lim", type: "fact", text: "Limits need matching sides.", links: ["t/lim--deck"] }]);
  await push("s2", "Deck", [{ key: "t/lim", type: "fact", text: "Squeeze theorem bounds functions between others." }]);
  assert.match((await node("t/lim--deck")).text, /Squeeze theorem/);
});

test("answers: a second source never silently replaces one", async () => {
  const q = "Sheet 9 #1: find the flux of F through the unit sphere S.";
  await push("s1", "Sheet 9", [{ key: "t/9-1", type: "question", text: q, answer: "4pi" }], "gemini");
  await call("amend", { key: "t/9-1", answer: "4pi/3", why: "checked by hand", by: "chat-a" });
  await push("s2", "Rerun", [{ key: "t/9-1", type: "question", text: q, answer: "12pi" }], "gemini");
  const n = await node("t/9-1", { reveal: true });
  assert.equal(n.answer, "4pi/3"); assert.match(n.warden_review, /different answers/);
  assert.match(JSON.stringify(await history("t/9-1", true)), /12pi/);
  assert.doesNotMatch(JSON.stringify(await history("t/9-1")), /12pi|4pi/);
  await push("s3", "Quiz", [{ key: "t/9-2", type: "question", text: "Sheet 9 #2: is the field conservative on its domain?", answer: "no" }], "gemini");
  await push("s4", "Chat", [{ key: "t/9-2", type: "question", text: "Sheet 9 #2: is the field conservative on its domain?", answer: "yes, curl is zero" }], "chat-a");
  assert.match((await node("t/9-2", { reveal: true })).answer, /^yes/, "a chat's answer beats Gemini's");
});

test("status, answer or links can change without touching the text", async () => {
  const q = "Sheet 4 #3: evaluate the double integral of xy over the unit square.";
  await push("s1", "Sheet 4", [{ key: "t/4-3", type: "question", text: q }]);
  assert.ok(!(await call("amend", { key: "t/4-3", status: "attempted", by: "a" })).isError);
  await call("amend", { key: "t/4-3", fix: "done", by: "a" });
  const n = await node("t/4-3"); assert.equal(n.text, q); assert.equal(n.status, "done"); assert.equal(n.ver, 1);
  assert.match((await call("amend", { key: "t/none", status: "done" })).text, /no node t\/none yet/);
});

test("an edit is all or nothing", async () => {
  await push("s1", "S", [{ key: "t/atom", type: "fact", text: "Original wording about electrons." }]);
  env.DB.failBatch = true;
  assert.ok((await call("amend", { key: "t/atom", fix: "Wording about protons.", by: "a" })).isError);
  assert.match((await node("t/atom")).text, /electrons/); assert.equal((await history("t/atom")).length, 0);
});

test("the warden never puts an older version back over a newer edit", async () => {
  fresh({ GEMINI_API_KEY: "x" });
  await push("s1", "Lec 5", [{ key: "t/limit", type: "fact", text: "The limit rule needs both one-sided limits." }], "gemini");
  for (const [fix, by] of [["Version A: continuity is required for the limit.", "chat-a"], ["Version B: matching one-sided limits are enough.", "chat-b"], ["Version C: the limits must exist and be equal; continuity is not needed.", "chat-b"]]) await call("amend", { key: "t/limit", fix, by });
  let prompt = "";
  const job = (i) => env.DB.raw.prepare("INSERT INTO jobs (id,kind,graph,title,source,status,created,updated) VALUES (?,'warden_task','t','Warden',?,'approved','2026','2026')").run(i, JSON.stringify({ id: "s1", title: "Lec 5", url: "https://x.test/a.pdf", mode: "conflicts", keys: ["t/limit"] }));
  globalThis.fetch = web((m, i) => { prompt = i.body; return say({ decisions: [{ key: "t/limit", choice: 0, reason: "matches" }] }); });
  job("w1"); await api("run_job", { id: "w1" });
  assert.match(prompt, /0: Version C/); assert.match((await node("t/limit")).text, /^Version C/); assert.equal((await node("t/limit")).conflict, undefined);
  // Edited while Gemini is reading: its pick is not applied.
  await call("amend", { key: "t/limit", fix: "Version D: written by another chat.", by: "chat-a" });
  globalThis.fetch = web(async () => { await call("amend", { key: "t/limit", fix: "Version E: the newest edit.", by: "chat-a" }); return say({ decisions: [{ key: "t/limit", choice: 1, reason: "older" }] }); });
  job("w2"); await api("run_job", { id: "w2" });
  assert.match((await node("t/limit")).text, /^Version E/);
});

test("a job that was cut off comes back, and one that keeps dying stops", async () => {
  fresh({ GEMINI_API_KEY: "x" });
  await ask("f1"); env.DB.raw.exec("UPDATE jobs SET status='running', updated='2026-01-01T00:00:00.000Z'");
  globalThis.fetch = web(() => say({ items: [{ key: "t/x", type: "fact", text: "It ran after all." }] }));
  await api("drain"); assert.equal(sql("SELECT status FROM jobs")[0].status, "done");
  await ask("f2"); for (let i = 0; i < 4; i++) { env.DB.raw.exec("UPDATE jobs SET status='running', updated='2026-01-01T00:00:00.000Z' WHERE json_extract(source,'$.id')='f2' AND kind='gemini_extract' AND status!='skipped'"); globalThis.fetch = web(() => new Response("", { status: 503 })); await api("drain"); }
  assert.deepEqual(sql("SELECT kind, status FROM jobs WHERE json_extract(source,'$.id')='f2' ORDER BY kind").map((r) => ({ ...r })), [{ kind: "claude_extract", status: "pending" }, { kind: "gemini_extract", status: "skipped" }]);
  env.DB.raw.exec("INSERT INTO jobs (id,kind,title,source,status,created,updated) VALUES ('live','gemini_extract','L','{\"id\":\"f3\"}','running','2026',strftime('%Y-%m-%dT%H:%M:%fZ','now'))");
  assert.deepEqual((await call("approve", { ids: ["live"] })).out.results, [], "a run in progress is left alone");
});

test("a cut-off Gemini reply: next model, then whole items, and no Claude job for one bad reply", async () => {
  fresh({ GEMINI_API_KEY: "x" });
  const cut = '{"items":[' + Array.from({ length: 6 }, (_, i) => `{"key":"t/k${i}","type":"fact","text":"Fact ${i} \\" with a quote"}`).join(",") + ',{"key":"t/z","text":"cut he';
  assert.equal(salvageItems(cut).length, 6); assert.equal(salvageItems("no json").length, 0);
  await ask("g1"); globalThis.fetch = web((m) => (m === "one" ? say(cut, "MAX_TOKENS") : say({ items: [{ key: "t/full", type: "fact", text: "Complete." }] })));
  await api("drain"); assert.ok(await node("t/full")); assert.equal(await node("t/k0"), undefined);
  await ask("g2"); globalThis.fetch = web(() => say(cut, "MAX_TOKENS")); await api("drain"); assert.ok(await node("t/k5"));
  await ask("g3"); globalThis.fetch = web(() => say('{"items":[{"key":"t/', "MAX_TOKENS")); await api("drain");
  assert.equal(sql("SELECT COUNT(*) n FROM jobs WHERE kind='claude_extract'")[0].n, 0);
});

test("quota: a per-minute limit only ends the pass, the daily one benches the key", async () => {
  fresh({ GEMINI_API_KEY: "x", WARDEN_GEMINI_KEY: "y" });
  await ask("q1"); globalThis.fetch = web(() => new Response('{"quotaId":"GenerateRequestsPerMinute"}', { status: 429 })); await api("drain");
  assert.equal(sql("SELECT COUNT(*) n FROM state WHERE k='quota429:main'")[0].n, 0);
  env.DB.raw.exec("UPDATE jobs SET status='approved'"); globalThis.fetch = web(() => new Response('{"quotaId":"GenerateRequestsPerDayPerProject"}', { status: 429 })); await api("drain");
  assert.equal(sql("SELECT COUNT(*) n FROM state WHERE k='quota429:main'")[0].n, 1);
});

test("requests: same title is not the same file, and another graph may have it too", async () => {
  await call("request_job", { graph: "t", source: { id: "1", title: "Tutorial.pdf", url: "https://x.test/1.pdf" } });
  const b = await call("request_job", { graph: "t", source: { id: "2", title: "Tutorial.pdf", url: "https://x.test/2.pdf" } });
  assert.equal(b.out.status, "approved"); assert.match(b.out.warden, /same title/);
  await push("9", "Formula sheet", [{ key: "g1/x", type: "formula", text: "Area is pi r squared." }], "a", "g1");
  assert.equal((await ask("9", {}, "g1")).out.status, "already_in_graph"); assert.equal((await ask("9", {}, "g2")).out.status, "approved");
});

test("the brief mentions approved Claude work and survives a broken value", async () => {
  await call("request_job", { kind: "claude_extract", graph: "t", source: { id: "c1", title: "Slides.pptx", canvas_file_id: "77" } });
  await call("approve", { ids: [sql("SELECT id FROM jobs")[0].id] });
  await call("get_brief", { mark_seen: true }); assert.match((await call("get_brief")).text, /Claude to-do \(approved\): Slides\.pptx/);
  env.DB.raw.exec("INSERT INTO state (k,v,updated) VALUES ('limits','{\"session\":\"1','2026')"); assert.ok(!(await call("get_brief")).isError);
});

test("hidden answers stay hidden", async () => {
  await push("s1", "Quiz", [{ key: "t/q1", type: "question", text: "Which bound holds for r; answer: SECRET", answer: "SECRET" }]);
  await call("set_state", { k: "review:t/q1", v: "stored answer is wrong, it should be SECRET2" });
  const seen = [await call("query", { q: "bound for r", graph: "t" }), await call("get_nodes", { keys: ["t/q1"], reveal: "false", history: true }), await call("get_state", { prefix: "review:" })].map((r) => r.text).join();
  assert.doesNotMatch(seen, /SECRET/); assert.match(seen, /warden doubts/);
  assert.match((await call("query", { q: "bound for r", graph: "t", reveal: true })).text, /SECRET2/);
});

test("push: broken links and long items don't sink or shorten anything quietly", async () => {
  const r = await push("s1", "Lec", [{ key: "t/a", type: "fact", text: "Fact A about vectors.", links: ["", "t/b"] }, { key: "t/long", type: "fact", text: "word ".repeat(400) }]);
  assert.equal(r.out.added, 2); assert.deepEqual(r.out.clipped, ["t/long"]); assert.match(r.out.note, /split them/);
  const g = await api("push_extract", { graph: "t", source: { id: "s2" }, items: [{ key: "", text: "x" }, { key: "t/ok", type: "fact", text: "Fine." }], _lenient: true });
  assert.equal(g.added, 1); assert.match(g.note, /1 item\(s\) without a key/);
});

test("merged keys keep pointing at the merged node", async () => {
  await push("s1", "One", [{ key: "t/spherical-coordinates", type: "definition", text: "Spherical coordinates use rho, theta and phi to locate a point in space." }]);
  assert.equal((await push("s2", "Two", [{ key: "t/spherical-coords", type: "definition", text: "Spherical coordinates use rho, theta and phi to locate a point in space." }])).out.aliased, 1);
  await push("s3", "Three", [{ key: "t/spherical-coords", type: "definition", text: "Volume element: rho squared sine phi, for triple integrals." }, { key: "t/ball", type: "fact", text: "A ball is easiest here.", links: ["t/spherical-coords"] }]);
  assert.equal(sql("SELECT COUNT(*) n FROM nodes WHERE key='t/spherical-coords'")[0].n, 0);
  assert.deepEqual((await node("t/ball")).links_to, ["t/spherical-coordinates"]);
});

test("a big push stays far under the free plan's 50 queries per request", async () => {
  const items = (word) => Array.from({ length: 120 }, (_, i) => ({ key: `t/item-${i}`, type: i % 2 ? "fact" : "question", text: `Item ${i} ${word} about topic number ${i} with several plain words.`, answer: i % 2 ? undefined : `${word} ${i}`, links: [`t/topic-${i % 9}`] }));
  await push("s1", "Lecture 1", items("alpha"));
  env.DB.calls = 0;
  const r = await push("s2", "Quiz 2", items("alpha").map((x, i) => ({ ...x, text: `Different statement entirely: gamma delta epsilon zeta eta theta, case ${i}.` })));
  assert.equal(r.out.siblings, 120); assert.ok(env.DB.calls < 40, `${env.DB.calls} queries`);
  assert.equal((await node("t/item-4--quiz-2", { reveal: true })).answer, "alpha 4");
});

test("graph filter: long names work and _ is not a wildcard", async () => {
  await push("s1", "S", [{ key: "axb/sub/n1", type: "fact", text: "Quantum tunnelling crosses barriers." }], "a", "axb/sub");
  assert.match((await call("query", { q: "quantum tunnelling", graph: "a_b" })).text, /No direct match|No graph hit/);
  assert.ok(!(await call("query", { q: "quantum", graph: "course/" + "a-rather-long-topic-name-".repeat(3) })).isError);
});

test("state: too big is refused, a long list says there is more", async () => {
  assert.match((await call("set_state", { k: "deadlines", v: { x: "y".repeat(9000) } })).text, /limit is 8000/);
  for (let i = 0; i < 305; i++) env.DB.raw.prepare("INSERT INTO state (k,v,updated) VALUES (?,'done','2026')").run("status:t/" + i);
  const s = (await call("get_state", { prefix: "status:" })).out; assert.equal(s.state.length, 300); assert.match(s.more, /first 300/);
});

test("every document has its own key prefix; a sheet and its solutions share one", () => {
  const tags = { "Lecture 10.pdf": "l10", "L9": "l9", "CS101 Lecture 10_11 - FT.pdf": "l10-11", "Tutorial 3.pdf": "t3", "T3.pdf": "t3", "Sheet 3 - Solutions.pdf": "sheet3", "Sheet 3.pdf": "sheet3", "midterm CS 101 F24 sol .pdf": "midterm-f24", "midterm CS 101 F25.pdf": "midterm-f25", "final CS 101 F25 ans.pdf": "final-f25", "final MATH 335 F24.pdf": "math335-final-f24",
    "Quiz1  model 2 CS 101 F25  sol.pdf": "quiz1-m2-f25", "Quiz 1 Version B Model Answer.pdf": "quiz1-vb", "Final exam 2025.pdf": "final-25", "CH.3_Research_Part5.pdf": "ch3-p5", "Ch.13_Worksheet#14_AnswerKey.pdf": "ws14", "lab1 task.c": "lab1-code", "Lab 1 Notes.pdf": "lab1", "Lecture 5 final.pdf": "l5", "Final project report.pdf": "final-project-report", "Estimation.pdf": "estimation", "": "doc" };
  for (const [title, tag] of Object.entries(tags)) assert.equal(docTag(title, "cs101"), tag, title);
  assert.notEqual(docSig("Sheet 3.pdf"), docSig("Sheet 3 Sol..pdf")); assert.notEqual(docSig("Quiz1 F24.pdf"), docSig("Quiz1 F25.pdf")); assert.equal(docSig("L12"), docSig("MATH101 Lecture 12.pdf", "math101")); assert.equal(docSig("Estimation.pdf"), "");
});

test("question 1 of two exams never lands on one node, but solutions answer their own exam", async () => {
  fresh({ GEMINI_API_KEY: "g" });
  const q = { a: "Q1: which recurrence describes merge sort on an array of n numbers?", b: "Q1: the shortest path tree of a weighted graph changes when a constant is added to every edge; true or false?" };
  let which = "a", answer = "";
  const prompts = [];
  globalThis.fetch = web((model, init) => { const p = JSON.parse(init.body).contents[0].parts[1].text, tag = p.match(/Keys: "t\/([\w-]+)-<number>"/)[1]; prompts.push(tag); return say({ items: [{ key: `t/${tag}-1`, type: "mcq", text: q[which], answer }, { key: `t/${tag}-map`, type: "map", text: `Sections of the paper ${which}` }] }); });
  const read = async (sid, title, w, a = "") => { which = w; answer = a; const r = await ask(sid, { title, detail: "full" }); await api("approve", { ids: [r.out.id] }); };
  await read("1", "midterm F24.pdf", "a"); await read("2", "midterm F25.pdf", "b");
  await read("3", "midterm F24 sol.pdf", "a", "T(n) = 2T(n/2) + n"); await read("4", "midterm F25 sol.pdf", "b", "true");
  assert.deepEqual(prompts, ["midterm-f24", "midterm-f25", "midterm-f24", "midterm-f25"]);
  assert.equal((await node("t/midterm-f24-1", { reveal: true })).answer, "T(n) = 2T(n/2) + n"); assert.equal((await node("t/midterm-f25-1", { reveal: true })).answer, "true");
  // Items stored under an older prefix keep it, unless that prefix was shared by several documents.
  await push("5", "Sheet 2.pdf", [{ key: "t/2-map", type: "map", text: "Sheet 2: four recurrences" }]); await read("6", "Sheet 2 Solutions.pdf", "a");
  for (const s of ["Sheet 7.pdf", "Tutorial 7.pdf"]) await push(s, s, [{ key: "t/7-map", type: "map", text: "Seven: sections" }]);
  await read("8", "Tutorial 7 Solutions.pdf", "b");
  assert.deepEqual(prompts.slice(4), ["2", "t7"]);
});

test("a question stays under its own document even when the model reuses another paper's key", async () => {
  fresh({ GEMINI_API_KEY: "g" });
  await push("1", "Quiz 1.pdf", [{ key: "t/quiz1-1", type: "mcq", text: "Quiz 1 #1: what does De Morgan's law say?" }, { key: "t/sets", type: "definition", text: "A set is a collection of distinct elements." }]);
  let prompt = "";
  globalThis.fetch = web((model, init) => { prompt = JSON.parse(init.body).contents[0].parts[1].text; return say({ items: [
    { key: "t/quiz1-1", type: "mcq", text: "Q1: how many ways are there to choose 4 engineers out of 15?" }, { key: "t/final-f25-2", type: "question", text: "Q2: find the mean of the density y/2 on [0,2].", links: ["t/quiz1-1", "t/sets"] },
    { key: "t/sets", type: "definition", text: "A set is a collection of distinct elements." }, { key: "t/overview", type: "map", text: "Two questions on one page" }] }); });
  const read = async () => { const r = await ask("2", { title: "Final F25.pdf", detail: "full", refresh: true }); await api("approve", { ids: [r.out.id] }); };
  await read();
  assert.doesNotMatch(prompt, /t\/quiz1-1/); assert.match(prompt, /t\/sets/); // only concepts are offered for reuse
  const mine = ["t/final-f25-2", "t/final-f25-map", "t/final-f25-quiz1-1", "t/sets"];
  assert.deepEqual(sql("SELECT key FROM sources WHERE source_id = '2' ORDER BY key").map((r) => r.key), mine);
  assert.deepEqual(sql("SELECT b FROM edges WHERE a = 't/final-f25-2' ORDER BY b").map((r) => r.b), ["t/final-f25-quiz1-1", "t/sets"]);
  assert.match((await node("t/quiz1-1")).text, /De Morgan/); assert.equal((await node("t/quiz1-1")).sources.length, 1);
  await read(); // the same file again: its own question keys are offered and reused, nothing is added
  assert.match(prompt, /t\/final-f25-2/); assert.deepEqual(sql("SELECT key FROM sources WHERE source_id = '2' ORDER BY key").map((r) => r.key), mine);
});

test("the answers in a solutions file beat a guess made from the question paper, in either order", async () => {
  fresh();
  const q = (n, answer) => [{ key: `t/final-f25-${n}`, type: "mcq", text: `Final F25 #${n}: which data structure speeds up Dijkstra, stack or priority queue?`, answer }];
  const see = async (n) => { const x = await node(`t/final-f25-${n}`, { reveal: true }); return [x.answer, !!x.warden_review]; };
  await push("1", "Final F25.pdf", q(1, "A) stack"), "gemini"); await push("2", "Final F25 solution.pdf", q(1, "C) priority queue"), "gemini");
  assert.deepEqual(await see(1), ["C) priority queue", false]); assert.ok(sql("SELECT 1 FROM history WHERE old = 'A) stack'").length); // the guess stays in history
  await push("2", "Final F25 solution.pdf", q(2, "C) priority queue"), "gemini"); await push("1", "Final F25.pdf", q(2, "A) stack"), "gemini");
  assert.deepEqual(await see(2), ["C) priority queue", false]);
  await push("3", "Final F25 answer key.pdf", q(2, "B) queue"), "gemini"); // two official files that disagree: a person has to look
  assert.deepEqual(await see(2), ["C) priority queue", true]);
  await push("9", "chat", q(3, "D) heap"), "chat-a"); await push("2", "Final F25 solution.pdf", q(3, "C) priority queue"), "gemini"); // nor does it silently replace a chat's answer
  assert.deepEqual(await see(3), ["D) heap", true]);
});

test("nightly check: a new exam that only looks like a known one is read; a file pushed by hand is not read twice", async () => {
  fresh({ CANVAS_TOKEN: "c", GEMINI_API_KEY: "g" });
  await push("100", "midterm CS 101 F24.pdf", [{ key: "cs101/a", type: "fact", text: "one" }], "chat-a", "cs101");
  await push("my-notes", "L12", [{ key: "cs101/b", type: "fact", text: "two" }], "chat-a", "cs101");
  const files = [[100, "midterm CS 101 F24.pdf"], [101, "midterm CS 101 F25.pdf"], [102, "midterm CS 101 F24.pdf"], [103, "CS101 Lecture 12.pdf"], [104, "Assignment 2.pdf"]];
  globalThis.fetch = web(() => say({ items: [] }), (s) => s.includes("/courses?") ? Response.json([{ id: 7, course_code: "CS101" }]) : s.includes("/modules?") ? Response.json([{ id: 1, items_count: files.length, items: files.map(([content_id, title]) => ({ type: "File", content_id, title })) }]) : s.includes("/files/") ? Response.json({ "content-type": "application/pdf" }) : null);
  await call("query", { q: "x" }); await api("warden", { canvas: true });
  assert.deepEqual(sql("SELECT json_extract(source, '$.id') i FROM jobs ORDER BY i").map((r) => r.i), ["101", "102", "104"]);
});

test("nightly check reads modules Canvas left empty", async () => {
  fresh({ GEMINI_API_KEY: "x", CANVAS_TOKEN: "t".repeat(30) });
  await push("s1", "Lecture 1", [{ key: "abc123/a", type: "fact", text: "Something about planes." }], "a", "abc123");
  globalThis.fetch = web(() => say({}), (s) => s.includes("/courses?") ? Response.json([{ id: 7, course_code: "ABC123" }]) : s.includes("/modules/1/items") ? Response.json([{ type: "File", content_id: 501, title: "Lecture 21.pdf" }]) : s.includes("/modules?") ? Response.json([{ id: 1, name: "Big", items_count: 1 }]) : s.includes("/api/v1/files/") ? Response.json({ "content-type": "application/pdf" }) : null);
  assert.match(JSON.stringify((await api("warden", { audit: false, repairs: false })).canvas), /Lecture 21/);
});

test("protocol version is negotiated", async () => {
  const init = async (v) => (await post(`/mcp/${KEY}`, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: v } })).result.protocolVersion;
  assert.equal(await init("1999-01-01"), "2025-11-25"); assert.equal(await init("2025-06-18"), "2025-06-18");
});
