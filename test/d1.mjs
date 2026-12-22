// A stand-in for Cloudflare D1 on Node's built-in SQLite, with the D1 limits that have bitten before:
// 100 bound parameters per statement and 50 bytes per LIKE pattern. batch() is a transaction, as on D1.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function makeDB(schema) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(schema, "utf8"));
  const val = (a) => { if (a === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported"); return typeof a === "boolean" ? Number(a) : a; };
  const run = (sql, args) => {
    if (args.length > 100) throw new Error("D1_ERROR: too many SQL variables");
    [...sql.matchAll(/LIKE\s+\?|\?/gi)].forEach((m, i) => { if (/^LIKE/i.test(m[0]) && Buffer.byteLength(String(args[i])) > 50) throw new Error("D1_ERROR: LIKE or GLOB pattern too complex"); });
    const st = db.prepare(sql), a = args.map(val);
    if (/^\s*(SELECT|WITH)/i.test(sql)) return { results: st.all(...a).map((r) => ({ ...r })), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(st.run(...a).changes) } };
  };
  const one = (sql, args) => { DB.calls++; return run(sql, args); };
  const stmt = (sql, args = []) => ({ sql, args, bind: (...a) => stmt(sql, a), all: async () => one(sql, args), run: async () => one(sql, args), first: async () => one(sql, args).results[0] ?? null });
  const DB = {
    raw: db, failBatch: false, calls: 0, // calls: queries as D1 counts them (a batch is one)
    prepare: (sql) => stmt(sql),
    async batch(list) {
      DB.calls++;
      if (DB.failBatch) { DB.failBatch = false; throw new Error("D1_ERROR: network connection lost"); }
      db.exec("BEGIN");
      try { const out = list.map((s) => run(s.sql, s.args)); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  return DB;
}
