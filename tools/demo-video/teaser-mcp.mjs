/**
 * Teaser 11, the MCP servers: one flight through AirBrief's server and FlightMD's, as an
 * assistant runs them. The picture is a terminal, not the web app: setup() runs the session for
 * real (mcp_session.py starts both servers over stdio) and the scenes print what they answered.
 *
 *   node record.mjs --story mcp --format 4x5   → out/mcp-4x5.mp4
 *
 * Needs the zurich pack, AirBrief installed with its mcp extra (pip install -e ".[mcp]") and
 * FlightMD's folder in FLIGHTMD_DIR, installed the same way in its own .venv. The flight is the
 * log of the flightmd story.
 */

import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { AREA, flightLog } from "./flightmd.mjs";
import { ending } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["zurich"];

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AREA_FILE = "zurich_flight_area.geojson";
const TERMINAL = "/mcp-terminal";

let session = null;

export async function setup(config, { health }) {
  if (!health.datapacks.includes("zurich")) throw new Error("The zurich data pack is not loaded (README, \"FlightMD and AirBrief together\").");
  if (!config.flightmdDir) throw new Error("Set FLIGHTMD_DIR to FlightMD's folder: the session starts its MCP server from there.");
  const work = path.join(config.workDir, "mcp");
  await mkdir(work, { recursive: true });
  await writeFile(path.join(work, AREA_FILE), JSON.stringify(AREA));
  const args = [path.join(HERE, "mcp_session.py"), "--work", work, "--area", AREA_FILE,
    "--log", await flightLog(config.cacheDir), "--flightmd", config.flightmdDir];
  if (config.flightmdPython) args.push("--flightmd-python", config.flightmdPython);
  const { stdout } = await promisify(execFile)(config.python, args, { maxBuffer: 64 * 1024 * 1024 });
  session = JSON.parse(stdout);
  return {};
}

const call = (tool) => session.calls.find((c) => c.tool === tool);

// the app's stylesheets and <html> classes carry its fonts, which the overlay's captions use
async function appLook(appUrl) {
  const home = await (await fetch(new URL("/", appUrl))).text();
  return {
    links: (home.match(/<link[^>]+rel="stylesheet"[^>]*>/g) ?? []).join(""),
    htmlClass: home.match(/<html[^>]*\sclass="([^"]*)"/)?.[1] ?? "",
  };
}

function terminalHtml(colors, look) {
  return `<!doctype html>
<html lang="en" class="${look.htmlClass}"><head><meta charset="utf-8"><title>MCP session</title>${look.links}<style>
  html, body { margin: 0; height: 100%; background: ${colors.bg}; }
  .window { position: absolute; inset: 120px 36px 236px; display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid ${colors.border}; border-radius: 14px; background: ${colors.surface}; box-shadow: 0 18px 60px rgba(0, 0, 0, 0.5); }
  .bar { display: flex; align-items: center; gap: 8px; padding: 15px 18px; border-bottom: 1px solid ${colors.border};
    color: ${colors.textMuted}; font: 500 19px ui-sans-serif, system-ui, "Segoe UI", sans-serif; }
  .bar i { width: 13px; height: 13px; border-radius: 50%; background: ${colors.border}; }
  .bar span { margin-left: 10px; }
  #out { flex: 1; overflow: hidden; padding: 26px 24px; color: ${colors.text};
    font: 25px/1.55 "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace; overflow-wrap: anywhere; white-space: pre-wrap; }
  .row { display: grid; grid-template-columns: 22ch 1fr; }
  .pair { display: grid; grid-template-columns: 10ch 1fr; }
  .gap { height: 0.9em; }
  .dim, .key { color: ${colors.textMuted}; }
  .airbrief { color: ${colors.accentText}; font-weight: 600; }
  .flightmd { color: #c4b5fd; font-weight: 600; }
  .tool { font-weight: 600; }
  .critical { color: #f58a8e; }
  .warning { color: ${colors.warn}; }
</style></head>
<body><div class="window"><div class="bar"><i></i><i></i><i></i><span>assistant · MCP over stdio</span></div><div id="out"></div></div></body></html>`;
}

// runs in the page: window.term, what the scenes print with
function installTerminal() {
  const out = document.getElementById("out");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const add = (target, tag, className, text = "") => {
    const node = Object.assign(document.createElement(tag), { className, textContent: text });
    target.append(node);
    return node;
  };
  // text, or [[class, text], ...]
  const fill = (target, value) => {
    for (const [cls, text] of typeof value === "string" ? [["", value]] : value) add(target, "span", cls, text);
  };
  window.term = {
    clear: () => out.replaceChildren(),
    gap: () => add(out, "div", "gap"),
    // a line typed one character at a time
    async type(parts) {
      const line = add(out, "div", "");
      for (const [cls, text] of parts) {
        const span = add(line, "span", cls);
        for (const ch of text) {
          span.textContent += ch;
          await wait(20);
        }
      }
    },
    // [key, value] lines one after the other; [null, value] takes the whole width
    async rows(rows) {
      for (const [key, value, cls = ""] of rows) {
        const row = add(out, "div", key === null ? cls : "row");
        if (key !== null) add(row, "span", "key", key);
        fill(key === null ? row : add(row, "span", cls), value);
        await wait(110);
      }
    },
  };
}

async function terminal(s, page, config) {
  if (!new URL(page.url()).pathname.startsWith(TERMINAL)) {
    // a page of our own on the app's address, so the overlay and its settings load as for any other
    const body = terminalHtml(config.colors, await appLook(config.appUrl));
    await page.route(`**${TERMINAL}`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body }));
    await s.goto(TERMINAL, page.locator("#out"));
    await page.evaluate(installTerminal);
  }
  await page.evaluate(() => window.term.clear());
}

const term = (page, method, arg) => page.evaluate(({ m, a }) => window.term[m](a), { m: method, a: arg });
const dim = (text) => [["dim", text]];

// "server ▸ tool", typed, then the arguments it was called with
async function ask(page, { server, tool, arguments: given }) {
  await term(page, "type", [[server, server], ["dim", " ▸ "], ["tool", tool]]);
  await term(page, "rows", Object.entries(given).map(([k, v]) => [`  ${k}`, dim(JSON.stringify(v))]));
}

/**
 * @param {{ cta: string, dataNote: string, config: any }} info
 */
export function buildScenes({ cta, dataNote, config }) {
  const open = ({ s, page }) => terminal(s, page, config);
  const started = async (page, server, command, options) => {
    await term(page, "type", [["dim", "$ "], ["", `${command} `], ["dim", options]]);
    await term(page, "rows", [[`${session.tools[server].length} tools`, session.tools[server].join("  ")]]);
  };
  return [
    {
      id: "hook",
      say: "AirBrief and FlightMD now talk to AI assistants.",
      speak: "Air Brief and Flight M D now talk to A I assistants.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: MCP servers",
          title: "Your assistant can run the checks.",
          subtitle: "AirBrief and FlightMD now speak the Model Context Protocol.",
        });
      },
    },
    {
      id: "tools",
      say: "Each one ships an MCP server. The assistant starts it and gets its tools.",
      speak: "Each one ships an M C P server. The assistant starts it, and gets its tools.",
      tail: 0.4,
      prepare: open,
      run: async ({ s, page }) => {
        await s.hold(0.3);
        await started(page, "airbrief", "python -m airbrief_core.mcp_server", "--datapacks … --files …");
        await term(page, "gap");
        await started(page, "flightmd", "python -m flightmd_core.mcp_server", "--files …");
        await s.hold(1.0);
      },
    },
    {
      id: "check",
      say: "Ask about a flight area, and it runs AirBrief's airspace check on the data pack for that place.",
      speak: "Ask about a flight area, and it runs Air Brief's airspace check, on the data pack for that place.",
      tail: 0.4,
      prepare: open,
      run: async ({ s, page }) => {
        const check = call("run_analysis");
        const { envelope } = check.result;
        const r = envelope.result;
        await s.hold(0.3);
        await ask(page, check);
        await term(page, "gap");
        await term(page, "rows", [
          ["datapack", envelope.datapack],
          ["zone_profile", r.zone_profile],
          ["altitude_agl_m", String(r.altitude_agl_m)],
          ["permission_required", String(r.permission_required), "warning"],
          ["zones", r.zones.map((z) => z.name).join("\n")],
          ["summary", r.summary],
        ]);
        await s.hold(1.0);
      },
    },
    {
      id: "log",
      say: "Hand it the flight log. FlightMD's rule engine decides every finding, and writes the parameter file.",
      speak: "Hand it the flight log. Flight M D's rule engine decides every finding, and writes the parameter file.",
      tail: 0.4,
      prepare: open,
      run: async ({ s, page }) => {
        const log = call("analyse_log");
        const sheet = call("get_param_sheet");
        const a = log.result;
        await s.hold(0.3);
        await ask(page, log);
        await term(page, "gap");
        await term(page, "rows", [
          ["overall_score", `${a.overall_score}  ${a.letter_grade}, ${a.score_label}`],
          ["airframe_name", a.vehicle.airframe_name],
          ["findings", String(a.findings.length)],
          ...a.findings.map((f) => [null, [[f.severity, f.severity], ["", f.title]], "pair"]),
        ]);
        await term(page, "gap");
        await ask(page, sheet);
        await term(page, "gap");
        await term(page, "rows", [
          ["file_name", sheet.result.file_name],
          ...sheet.result.params.map((x) => [x.param_name, `${x.current_value} → ${x.suggested_value}`]),
        ]);
        await s.hold(1.0);
      },
    },
    {
      id: "audit",
      say: "Then the same flight goes back to AirBrief: audited against the zones and the terrain, and into a brief with its hash.",
      speak: "Then the same flight goes back to Air Brief. Audited against the zones and the terrain, and into a brief with its hash.",
      tail: 0.6,
      prepare: open,
      run: async ({ s, page }) => {
        const audit = call("audit_flight");
        const brief = call("get_brief");
        const r = audit.result.envelope.result;
        const assessed = brief.result.sections.filter((x) => x.status === "assessed").map((x) => x.key);
        await s.hold(0.3);
        await ask(page, audit);
        await term(page, "gap");
        await term(page, "rows", [
          ["max_agl_m", `${r.max_agl_m}  (ceiling_agl_m ${r.ceiling_agl_m})`],
          ["time_above_limit_s", String(r.time_above_limit_s)],
          ["overflown_population", String(r.overflown_population)],
          ...r.issues.map((x) => [x.code, x.message]),
        ]);
        await term(page, "gap");
        await ask(page, brief);
        await term(page, "gap");
        await term(page, "rows", [
          ["assessed", assessed.join(", ")],
          ["brief_sha256", ""],
          [null, brief.result.provenance.brief_sha256],
        ]);
        await s.hold(1.2);
      },
    },
    ending({ cta, dataNote }),
  ];
}
