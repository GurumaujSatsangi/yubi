// Records the overview video with headless Chrome (real time, about 90 s).
// Usage: node scripts/video/render.mjs <audioDir> [--preview]
// Output: docs/media/project-overview.mp4 and docs/media/project-overview.png
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const audioDir = process.argv[2] ?? path.join(here, "audio");
const preview = process.argv.includes("--preview");
const outDir = path.resolve("docs/media");
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 4777;

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST") {
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => {
      const body = Buffer.concat(parts);
      if (url.pathname === "/out/video") writeFileSync(path.join(outDir, "project-overview.mp4"), body);
      if (url.pathname === "/out/poster") writeFileSync(path.join(outDir, "project-overview.png"), body);
      console.log(url.pathname, body.length, "bytes");
      res.end("ok");
      if (url.pathname === "/out/done") { chrome?.kill(); server.close(); }
    });
    return;
  }
  const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const full = file.startsWith("audio/") ? path.join(audioDir, file.slice(6)) : path.join(here, file);
  let data;
  try { data = readFileSync(full); } catch { return res.writeHead(404).end(); }
  const type = full.endsWith(".html") ? "text/html" : full.endsWith(".json") ? "application/json" : "audio/mpeg";
  res.writeHead(200, { "content-type": type }).end(data);
});

let chrome;
server.listen(PORT, () => {
  console.log(`serving on http://localhost:${PORT}`);
  if (preview) return; // open http://localhost:4777/?t=12 in a browser to check frames
  const profile = mkdtempSync(path.join(os.tmpdir(), "vcf-video-"));
  chrome = spawn(CHROME, ["--headless=new", `--user-data-dir=${profile}`, "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--window-size=1280,720",
    `--remote-debugging-port=0`, `http://localhost:${PORT}/?record=1`], { stdio: "ignore" });
  console.log("recording in headless Chrome (real time)...");
});
