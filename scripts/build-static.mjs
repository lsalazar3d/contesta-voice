// Builds a static, server-free copy of the dashboard + simulator (engine runs in the browser).
// Output: static-demo/ (deployable to any static host). Phone calls still need the Node server.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "static-demo");
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, "public"), out, { recursive: true });
fs.cpSync(path.join(root, "shared"), path.join(out, "shared"), { recursive: true });
const indexPath = path.join(out, "index.html");
const html = fs.readFileSync(indexPath, "utf8").replace('<script type="module" src="/app.js"></script>', '<script>window.CONTESTA_STATIC = true;</script>\n  <script type="module" src="/app.js"></script>');
fs.writeFileSync(indexPath, html);
console.log("static demo written to", out);
