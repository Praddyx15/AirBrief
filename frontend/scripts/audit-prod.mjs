// The audit CI runs on the web app's runtime packages: `npm audit --omit=dev`, failing on any
// moderate or worse advisory, except those in audit-allowlist.json. Each of those says why it
// can't reach AirBrief and until when; past that date it fails again, so someone looks.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const allowed = JSON.parse(readFileSync(new URL("../audit-allowlist.json", import.meta.url), "utf8"));
const today = new Date().toISOString().slice(0, 10);

// one string through the shell: npm is npm.cmd on Windows
const run = spawnSync("npm audit --omit=dev --json", { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 });
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(run.stderr || "npm audit printed no report");
  process.exit(1);
}

const failures = new Set();
const accepted = new Set();
for (const [name, entry] of Object.entries(report.vulnerabilities ?? {})) {
  for (const via of entry.via) {
    // a string names another finding this package depends on; that one is checked on its own
    if (typeof via === "string" || RANK[via.severity] < RANK.moderate) continue;
    const id = via.url.split("/").pop();
    const ok = allowed.find((a) => a.id === id && a.package === name);
    if (ok && ok.review_by >= today) accepted.add(`${id} in ${name} (until ${ok.review_by}): ${ok.reason}`);
    else failures.add(`${via.severity} ${name}: ${via.title} ${via.url}${ok ? `; accepted until ${ok.review_by}, look again` : ""}`);
  }
}

for (const line of accepted) console.log(`accepted ${line}`);
if (failures.size) {
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log("no moderate or worse advisory in the runtime packages");
