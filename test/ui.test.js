// End-to-end UI check: headless Chrome loads the dashboard, auto-runs a scenario in the
// browser simulator, and we assert the rendered DOM shows the booking. Skips without Chrome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createApp, createServer } from "../src/server.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/store.js";

const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", process.env.CHROME_PATH].find((p) => p && fs.existsSync(p));

function dumpDom(url) {
  return new Promise((resolve, reject) => {
    execFile(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--virtual-time-budget=20000", "--dump-dom", url], { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

test("dashboard + simulator render and complete scenarios in a real browser", { skip: !CHROME && "Chrome not installed" }, async () => {
  const app = createApp({ config: loadConfig({ DATA_FILE: "" }), store: new Store(""), log: () => {} });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const dom = await dumpDom(base + "/?autoplay=switch");
    assert.match(dom, /data-scenario-done="switch"/);
    assert.match(dom, /Language switched → Español/);
    assert.match(dom, /Booked · CT-\d{4}/);
    assert.match(dom, /Carlos Mendez/);
    assert.match(dom, /quedó agendado/);
    const dom2 = await dumpDom(base + "/?autoplay=spanish");
    assert.match(dom2, /Emergency detected \(water\)/);
    assert.match(dom2, /EMERGENCY · water/);
  } finally {
    server.close();
  }
});
