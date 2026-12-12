// Imports a graphify graph.json into Graph Vader as a curated layer, not a raw symbol dump:
//   <g>/overview            what the project is made of (areas, most connected pieces)
//   <g>/area-<community>    one node per community: size, key pieces, main files, neighbouring areas
//   top code nodes          the most connected classes/functions, with file and neighbours
//   semantic nodes          meaning-level notes graphify extracted from docs (decisions, briefs, reviews)
// Pushes through the local desktop-app proxy (http://127.0.0.1:4319) by default. Without the app, set GRAPH_VADER_API=https://<your-worker>.workers.dev/api/<URL_KEY>.
// Usage: node scripts/import-graphify.mjs <graph.json> <graph> "<project title>" [--code 60] [--semantic 150] [--dry]
import { readFileSync, statSync } from "node:fs";

const [file, graph, title] = process.argv.slice(2);
if (!file || !graph || !title) { console.error("usage: import-graphify.mjs <graph.json> <graph> <title>"); process.exit(1); }
const opt = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? Number(process.argv[i + 1]) : def; };
const CODE_N = opt("--code", 60), SEM_N = opt("--semantic", 150), DRY = process.argv.includes("--dry");
const API = (process.env.GRAPH_VADER_API || "http://127.0.0.1:4319/api/app").replace(/\/$/, "");

const j = JSON.parse(readFileSync(file, "utf8"));
const nodes = j.nodes || [], links = j.links || j.edges || [];
const byId = new Map(nodes.map((n) => [n.id, n]));
const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x";
const clip = (s, n) => (s = String(s || "")).length > n ? s.slice(0, n - 1) + "…" : s;
const deg = new Map(), nb = new Map();
for (const l of links) {
  const a = typeof l.source === "object" ? l.source.id : l.source, b = typeof l.target === "object" ? l.target.id : l.target;
  if (!byId.has(a) || !byId.has(b) || a === b) continue;
  deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1);
  (nb.get(a) || nb.set(a, []).get(a)).push(b); (nb.get(b) || nb.set(b, []).get(b)).push(a);
}
const d = (n) => deg.get(n.id) || 0;
const isNoise = (n) => !n.source_file && n._origin === "ast"; // imports like dart:convert, react
const area = (n) => n.community_name || `community ${n.community}`;

// communities
const comm = new Map();
for (const n of nodes) { const k = area(n); (comm.get(k) || comm.set(k, []).get(k)).push(n); }
const areaKey = new Map([...comm.keys()].map((k) => [k, `${graph}/area-${slug(k)}`]));
const items = [], used = new Set();
const uniq = (k) => { let x = k, i = 2; while (used.has(x)) x = `${k}-${i++}`; used.add(x); return x; };

// pick nodes
const pickCode = nodes.filter((n) => n._origin === "ast" && !isNoise(n)).sort((a, b) => d(b) - d(a)).slice(0, CODE_N);
const pickSem = nodes.filter((n) => n._origin !== "ast").sort((a, b) => d(b) - d(a)).slice(0, SEM_N);
const picked = [...pickCode, ...pickSem];
const keyOf = new Map(picked.map((n) => [n.id, uniq(`${graph}/${slug(n.label || n.id)}`)]));

const typeOf = (n) => n._origin === "ast" ? (n._callable_class ? "component" : n._callable ? "function" : "module") : ({ document: "fact", paper: "fact", image: "fact", code: "component" }[n.file_type] || "fact");
for (const n of picked) {
  const generic = /^(list|map|set|string|int|bool|double|void|object|future|stream|widget|state|key|context|string get|dynamic|function|props|children|value|data|index|event|error|e|i|x)$/i;
  const nbs = [...new Set(nb.get(n.id) || [])].map((x) => byId.get(x)).filter((x) => x && !isNoise(x) && !generic.test(String(x.label).trim())).sort((a, b) => d(b) - d(a));
  const names = nbs.slice(0, 6).map((x) => x.label).join(", ");
  items.push({
    key: keyOf.get(n.id), type: typeOf(n),
    text: clip(`${n.label}${n.source_file ? ` (${n.source_file}${n.source_location ? " " + n.source_location : ""})` : ""} · area: ${area(n)}${names ? ` · connects to: ${names}` : ""}`, 600),
    links: [areaKey.get(area(n)), ...nbs.filter((x) => keyOf.has(x.id)).slice(0, 8).map((x) => keyOf.get(x.id))],
  });
}

// areas (skip thin ones)
const areas = [...comm.entries()].filter(([, ns]) => ns.length >= 3).sort((a, b) => b[1].length - a[1].length);
for (const [name, ns] of areas) {
  const top = ns.filter((n) => !isNoise(n)).sort((a, b) => d(b) - d(a));
  const files = Object.entries(ns.reduce((m, n) => (n.source_file && (m[n.source_file] = (m[n.source_file] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([f]) => f);
  const cross = {};
  for (const n of ns) for (const x of nb.get(n.id) || []) { const o = byId.get(x); if (o && area(o) !== name) cross[area(o)] = (cross[area(o)] || 0) + 1; }
  const near = Object.entries(cross).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  used.add(areaKey.get(name));
  items.push({
    key: areaKey.get(name), type: "area",
    text: clip(`${title} area "${name}": ${ns.length} nodes. Key pieces: ${top.slice(0, 8).map((n) => n.label).join(", ")}.${files.length ? ` Main files: ${files.join(", ")}.` : ""}${near.length ? ` Works with: ${near.join(", ")}.` : ""}`, 900),
    links: [...top.filter((n) => keyOf.has(n.id)).slice(0, 8).map((n) => keyOf.get(n.id)), ...near.map((k) => areaKey.get(k)).filter((k) => k && areas.some(([a]) => areaKey.get(a) === k))],
  });
}

// overview
const date = statSync(file).mtime.toISOString().slice(0, 10);
const godNames = pickCode.slice(0, 8).map((n) => n.label).concat(pickSem.slice(0, 6).map((n) => n.label));
items.unshift({
  key: `${graph}/overview`, type: "overview",
  text: clip(`${title}: graphify map from ${date}, ${nodes.length} nodes, ${links.length} links, ${comm.size} areas. Biggest areas: ${areas.slice(0, 10).map(([k, ns]) => `${k} (${ns.length})`).join(", ")}. Most connected: ${godNames.join(", ")}. This hub copy is curated (areas, top pieces, doc notes); the full graph is graphify-out/graph.json in the project folder.`, 1100),
  links: areas.slice(0, 12).map(([k]) => areaKey.get(k)),
});

console.log(`${title}: ${items.length} items (${pickCode.length} code, ${pickSem.length} semantic, ${areas.length} areas, 1 overview)`);
if (DRY) { console.log(JSON.stringify(items.slice(0, 3), null, 1)); process.exit(0); }
const source = { id: `graphify:${graph}`, title: `graphify map: ${title} (${date})` };
let added = 0, linked = 0;
for (let i = 0; i < items.length; i += 60) {
  const r = await (await fetch(`${API}/push_extract`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ graph, source, items: items.slice(i, i + 60), by: "claude-code", _lenient: true }) })).json();
  if (r.error) { console.log("ERROR", r.error); process.exit(1); }
  added += r.added; linked += r.linked;
}
console.log(`pushed: +${added} new, ${linked} linked`);
