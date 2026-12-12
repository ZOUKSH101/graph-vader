// Graph Vader desktop app: a tiny local server that shows the live dashboard and proxies its API.
// The secret URL key stays in %USERPROFILE%\.graph-vader\key.dpapi (Windows-encrypted); it never goes in a shortcut or the window's address.
const http = require("http"), fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || "").split("=")[1] || d;
const PORT = Number(arg("port", 4319)), IDLE_MIN = Number(arg("idle-exit", 120));
const DIR = path.join(process.env.USERPROFILE, ".graph-vader");
const HUB = JSON.parse(fs.readFileSync(path.join(DIR, "config.json"), "utf8")).url.replace(/\/$/, "");
const KEY = execFileSync("powershell", ["-NoProfile", "-Command", `$s = (Get-Content -Raw '${path.join(DIR, "key.dpapi")}').Trim() | ConvertTo-SecureString; [System.Net.NetworkCredential]::new('', $s).Password`], { encoding: "utf8" }).trim();
let last = Date.now();
setInterval(() => { if (Date.now() - last > IDLE_MIN * 60e3) process.exit(0); }, 60e3).unref();
const icon = fs.readFileSync(path.join(__dirname, "icon.png"));
http.createServer(async (req, res) => {
  last = Date.now();
  // Only this machine's own dashboard may use the key: block other websites (Origin / Sec-Fetch-Site) and DNS rebinding (Host).
  const host = String(req.headers.host || ""), origin = req.headers.origin, site = req.headers["sec-fetch-site"];
  const local = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
  if (!local.includes(host) || (origin && !local.map((h) => "http://" + h).includes(origin)) || (site && !["same-origin", "none"].includes(site))) { res.writeHead(403); return res.end("Forbidden"); }
  try {
    if (req.url === "/api/ping") return res.end("ok");
    if (req.url === "/favicon.png") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(icon); }
    if (req.url === "/" || req.url.startsWith("/ui")) {
      // The dashboard reads its key from the path, so serve it at /ui/app/ and route /api/app/* through here.
      if (req.url === "/") { res.writeHead(302, { Location: "/ui/app/" }); return res.end(); }
      const html = await (await fetch(`${HUB}/ui/${KEY}`)).text();
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(html.replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="/favicon.png">'));
    }
    const m = req.url.match(/^\/api\/app\/(.*)$/);
    if (!m) { res.writeHead(404); return res.end("Not found"); }
    const body = req.method === "POST" ? await new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); }) : undefined;
    const up = await fetch(`${HUB}/api/${KEY}/${m[1]}`, { method: req.method, headers: { "Content-Type": "application/json", "X-Hub-Client": req.headers["x-hub-client"] || "dashboard" }, body });
    res.writeHead(up.status, { "Content-Type": up.headers.get("content-type") || "application/json" });
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch (e) { res.writeHead(502, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: String(e.message || e) })); }
}).listen(PORT, "127.0.0.1");
