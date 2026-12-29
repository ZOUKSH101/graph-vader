// Possible duplicate nodes: same graph and type, word-set Jaccard >= 0.9. No imports, so the laptop runner can use it
// too: the scan runs there each night (scripts/runner.mjs cluster), not in the worker, whose free-plan CPU limit is 10 ms.
// Prefix filtering: two sets that reach the threshold must share a word among their rarest few, so only nodes that
// do are compared instead of every pair. Rows: { graph, type, key, text, alias } (alias = the key this one points to).
export const DUP_J = 0.9, DUP_MAX = 20;
export function findDuplicates(rows, max = DUP_MAX) {
  const groups = new Map();
  for (const r of [...rows].sort((a, b) => (a.graph < b.graph ? -1 : a.graph > b.graph ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (r.type === "stub" || r.type === "progress" || String(r.key).includes("/session/")) continue; // session notes are never merged
    const words = [...new Set(String(r.text || "").toLowerCase().replace(/\p{P}/gu, " ").split(/\s+/).filter(Boolean))];
    if (!words.length) continue;
    const g = r.graph + "\u0000" + r.type;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ key: r.key, alias: r.alias || null, words });
  }
  const pairs = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const freq = new Map();
    for (const n of list) for (const w of n.words) freq.set(w, (freq.get(w) || 0) + 1);
    const index = new Map();
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      n.set = new Set(n.words);
      const ordered = [...n.words].sort((x, y) => freq.get(x) - freq.get(y) || (x < y ? -1 : x > y ? 1 : 0));
      const prefix = ordered.slice(0, n.words.length - Math.ceil(DUP_J * n.words.length - 1e-9) + 1);
      const cand = new Set();
      for (const w of prefix) for (const j of index.get(w) || []) cand.add(j);
      for (const j of [...cand].sort((x, y) => x - y)) {
        const a = list[j];
        if (a.alias === n.key || n.alias === a.key) continue; // already redirected one to the other
        if (Math.min(a.set.size, n.set.size) < DUP_J * Math.max(a.set.size, n.set.size)) continue;
        let common = 0;
        for (const w of n.set) if (a.set.has(w)) common++;
        if (common / (a.set.size + n.set.size - common) < DUP_J) continue;
        pairs.push([a.key, n.key]);
        if (pairs.length >= max) return pairs;
      }
      for (const w of prefix) { if (!index.has(w)) index.set(w, []); index.get(w).push(i); }
    }
  }
  return pairs;
}
