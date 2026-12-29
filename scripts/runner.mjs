// Laptop runner for Graph Vader. No dependencies (Node 18+). Windows only for the toast and DPAPI key.
//   node runner.mjs brief [--limits '{"session":"12%","week":"38%","session_resets":"14:30","week_resets":"Mon"}'] [--force]
//       Posts your Claude limits (if given), then shows a Windows notification only when something was added
//       or needs approval. The notification button opens the approvals page.
//   node runner.mjs cluster [--graph q3-launch]
//       Pulls the graph, clusters it with graphify (communities), pushes community ids back.
//   node runner.mjs status
// Config: %USERPROFILE%\.graph-vader\config.json { "url": "https://graph-vader.<you>.workers.dev" }
//         %USERPROFILE%\.graph-vader\key.dpapi  (URL key, encrypted for your Windows account; written by deploy.ps1)
// Overrides for testing: GRAPH_VADER_URL, GRAPH_VADER_KEY.
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const DIR = join(homedir(), ".graph-vader");
const args = process.argv.slice(2);
const cmd = args[0] || "status";
const opt = (name) => { const i = args.indexOf("--" + name); return i > 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes("--" + name);

function config() {
  const url = process.env.GRAPH_VADER_URL || (existsSync(join(DIR, "config.json")) && JSON.parse(readFileSync(join(DIR, "config.json"), "utf8")).url);
  if (!url) throw new Error(`No hub URL. Run scripts\\deploy.ps1 first (it writes ${join(DIR, "config.json")}).`);
  let key = process.env.GRAPH_VADER_KEY;
  if (!key) {
    const f = join(DIR, "key.dpapi");
    if (!existsSync(f)) throw new Error(`No key at ${f}. Run scripts\\deploy.ps1 or scripts\\set-secrets.ps1.`);
    key = execFileSync("powershell", ["-NoProfile", "-Command", `$s = (Get-Content -Raw '${f}').Trim() | ConvertTo-SecureString; [System.Net.NetworkCredential]::new('', $s).Password`], { encoding: "utf8" }).trim();
  }
  return { url: url.replace(/\/$/, ""), key };
}

async function api(c, op, body, qs = "") {
  const r = await fetch(`${c.url}/api/${c.key}/${op}${qs}`, body ? { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Client": "runner" }, body: JSON.stringify(body) } : { headers: { "X-Hub-Client": "runner" } });
  const d = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || d.error) throw new Error(`${op}: ${d.error || r.status}`);
  return d;
}

// The dashboard opens through the desktop app's local server, so the secret key never lands in a notification,
// the address bar or browser history. The server is started when it isn't running and stops after 12 idle hours.
const APP = "http://127.0.0.1:4319";
async function dashboard(hash = "") {
  const up = () => fetch(`${APP}/api/ping`, { signal: AbortSignal.timeout(800) }).then((r) => r.ok, () => false);
  if (!(await up())) {
    spawn(process.execPath, [join(fileURLToPath(new URL("..", import.meta.url)), "app", "server.js"), "--port=4319", "--idle-exit=720"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    for (let i = 0; i < 40 && !(await up()); i++) await new Promise((r) => setTimeout(r, 250));
  }
  return `${APP}/ui/app/${hash}`;
}

const xml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));
function toast(title, lines, openUrl) {
  // Built-in WinRT toast through Windows PowerShell; no modules needed. Uses PowerShell's app id so it shows in Action Center.
  const body = lines.slice(0, 3).map((l) => `<text>${xml(l)}</text>`).join("");
  const payload = `<toast activationType="protocol" launch="${xml(openUrl)}" duration="long"><visual><binding template="ToastGeneric"><text>${xml(title)}</text>${body}</binding></visual>` +
    `<actions><action content="Open approvals" activationType="protocol" arguments="${xml(openUrl)}"/><action content="Later" activationType="system" arguments="dismiss"/></actions></toast>`;
  const ps = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml([Console]::In.ReadToEnd())
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
  execFileSync("powershell", ["-NoProfile", "-Command", ps], { input: payload });
}

async function brief() {
  const c = config();
  const limits = opt("limits");
  if (limits) await api(c, "state", { k: "limits", v: JSON.parse(limits) });
  const b = await api(c, "brief");
  if (b.quiet && !flag("force")) { console.log("Quiet day: nothing added, nothing to approve. No notification."); return; }
  const lines = b.text.split("\n").slice(1);
  const pend = b.pending.length;
  const title = pend ? `${pend} to approve` : /^Claude to-do/m.test(b.text) && !b.added.length ? "files waiting for Claude" : "added today";
  toast(`Graph hub · ${title}`, lines.filter((l) => !l.startsWith("Reply")), await dashboard("#approvals"));
  await api(c, "brief", null, "?mark_seen=1");
  console.log(b.text);
}

async function cluster() {
  const c = config();
  const graph = opt("graph");
  const d = await api(c, "export", null, graph ? `?graph=${encodeURIComponent(graph)}` : "");
  if (d.nodes.length < 3) { console.log("Too few nodes to cluster."); return; }
  const tmp = mkdtempSync(join(tmpdir(), "graph-vader-"));
  const ext = { nodes: d.nodes.map((n) => ({ id: n.key, label: n.key.split("/").pop(), file_type: "document", source_file: "hub/" + n.graph, hub_key: n.key })), edges: d.edges.map((e) => ({ source: e.a, target: e.b, relation: e.rel || "links", confidence: "EXTRACTED", source_file: "hub" })), hyperedges: [] };
  writeFileSync(join(tmp, "extraction.json"), JSON.stringify(ext));
  const py = process.env.GRAPHIFY_PYTHON || join(process.env.APPDATA || "", "uv", "tools", "graphifyy", "Scripts", "python.exe");
  const script = `import json,sys\nfrom graphify.build import build_from_json\nfrom graphify.cluster import cluster\nG=build_from_json(json.load(open(sys.argv[1],encoding='utf-8')))\nc=cluster(G)\nc=c[0] if isinstance(c,tuple) else c\nout={}\nfor k,v in c.items():\n  for n in v: out[G.nodes[n].get('hub_key', n)]=int(k)\njson.dump(out,open(sys.argv[2],'w',encoding='utf-8'))`;
  writeFileSync(join(tmp, "cluster.py"), script);
  execFileSync(py, [join(tmp, "cluster.py"), join(tmp, "extraction.json"), join(tmp, "out.json")], { stdio: ["ignore", "ignore", "inherit"] });
  const communities = JSON.parse(readFileSync(join(tmp, "out.json"), "utf8"));
  const r = await api(c, "clusters", { communities });
  console.log(`Clustered ${d.nodes.length} nodes into ${new Set(Object.values(communities)).size} communities; updated ${r.updated}.`);
  // Possible duplicates: scanned here because the worker's free-plan CPU limit (10 ms) is too small for it. Only proposed
  // in the brief ("Possible duplicates: a = b"); nothing is merged. A failure here never fails the clustering.
  if (!graph) try {
    const { findDuplicates } = await import(new URL("../src/dupes.js", import.meta.url).href);
    const [t, al] = await Promise.all([api(c, "export", null, "?text=1"), api(c, "state", null, "?prefix=alias:")]);
    const alias = new Map((al.state || []).map((x) => [x.k.slice(6), String(x.v)]));
    const pairs = findDuplicates(t.nodes.map((n) => ({ ...n, alias: alias.get(n.key) })));
    await api(c, "state", { k: "warden:merges", v: pairs });
    console.log(`Possible duplicates: ${pairs.length}.`);
  } catch (e) { console.log("Duplicate scan skipped: " + (e.message || e)); }
}

async function status() {
  const c = config();
  const [g, b] = await Promise.all([api(c, "graphs"), api(c, "brief")]);
  console.log(g.graphs.map((x) => `${x.graph.padEnd(32)} ${String(x.nodes).padStart(5)} nodes${x.note ? "  (" + x.note + ")" : ""}`).join("\n") || "No graphs yet.");
  console.log("\n" + b.text);
  console.log(`\nDashboard: ${c.url}/ui/<key>  (open it with: node runner.mjs open)`);
}

async function open() {
  execFileSync("cmd", ["/c", "start", "", await dashboard()]);
}

const run = { brief, cluster, status, open }[cmd];
if (!run) { console.error(`Unknown command: ${cmd}. Use brief, cluster, status or open.`); process.exit(2); }
run().catch((e) => { console.error(e.message); process.exit(1); });
