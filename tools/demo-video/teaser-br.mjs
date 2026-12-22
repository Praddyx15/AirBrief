/**
 * Teaser 10, Brazil's rules: the FRZ's height steps around Natal's airport and the longer ones in
 * the sectors off its runway ends, then a survey in line with the runway, where the limit is
 * 100 ft, and the rules picked from the pack's country.
 *
 *   node record.mjs --story br --format 4x5   → out/br-4x5.mp4
 *
 * Needs a Natal pack built with --iso3 BRA (it then names br_decea), tall enough for its own map
 * to fill the 4:5 frame; --skip population leaves out Brazil's WorldPop file, a long download:
 *   python -m seed.datapack --bbox=-35.52,-6.07,-35.22,-5.47 --name natal --iso3 BRA --skip population
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["natal"];

// a block 4 km off the east end of runway 12/30, on its extended centreline
const SURVEY = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Natal survey" },
      geometry: { type: "Polygon", coordinates: [[[-35.31994, -5.78036], [-35.31434, -5.78036], [-35.31434, -5.77536], [-35.31994, -5.77536], [-35.31994, -5.78036]]] },
    },
  ],
};

export async function setup(config) {
  return { survey: await uploadFile(config.apiUrl, "natal_survey.geojson", JSON.stringify(SURVEY)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

// click one of the map's controls a few times, off camera
async function press(page, button, times) {
  for (let i = 0; i < times; i++) {
    await page.getByRole("button", { name: button, exact: true }).click();
    await page.waitForTimeout(400);
  }
}

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "Brazil doesn't draw a circle around its airports. It draws a staircase.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: Brazil",
          title: "Brazil's rules, built in.",
          subtitle: "ICA 100-40: height steps around every airport, further off the runway ends.",
        });
      },
    },
    {
      id: "steps",
      say: "Around Natal's airport the limit steps up with distance. Off each end of the runway, it reaches further.",
      tail: 0.4,
      prepare: async ({ s, page }) => {
        await openWorkspace(s, page, "/w/view?m=airspace", page.getByRole("button", { name: "New operation", exact: true }));
        await page.keyboard.press("Control+k");
        const palette = page.getByRole("dialog", { name: "Command palette" });
        await palette.getByRole("combobox", { name: "Search commands" }).fill("SBSG");
        await palette.getByRole("option", { name: /SBSG · / }).first().click();
        await page.getByRole("region", { name: "Go to result" }).waitFor();
        await page.getByRole("region", { name: "Context layers" }).getByRole("switch", { name: /^Aerodrome zone rings .*\d+ features?$/ }).waitFor();
        // one level in: the steps and both sectors, about 16 km end to end, fill the map
        await press(page, "Zoom in", 1);
        // the place card covers the top of the map; the rings stay on without it
        await page.getByRole("region", { name: "Go to result" }).getByRole("button", { name: "Clear", exact: true }).click();
        // the place lands low in the map: bring the airport to the middle
        await press(page, "Pan south", 2);
        await s.tilesQuiet();
      },
      run: async ({ s, page }) => {
        await s.hold(0.4);
        await s.spotlight(mapCanvas(page), "The FRZ's height steps, and the longer ones off each runway end");
      },
    },
    {
      id: "check",
      say: "A survey four kilometres off the end of the runway. To the side, you could fly to 120 metres here. In line with the runway, the limit is 100 feet.",
      speak: "A survey four kilometres off the end of the runway. To the side, you could fly to a hundred and twenty metres here. In line with the runway, the limit is one hundred feet.",
      tail: 0.4,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "survey", "airspace"), checkButton(page));
        // three levels out, so the sector the block sits in is in view
        await press(page, "Zoom out", 3);
        await s.tilesQuiet();
      },
      run: async ({ s, page }) => {
        const bands = page.getByRole("region", { name: "Aerodrome bands", exact: true });
        await startRun(s, page, checkButton(page), bands);
        await s.waitFor(bands);
        await s.hold(0.3);
        await s.spotlight(bands, "In the approach sector: 100 ft here");
      },
    },
    {
      id: "rules",
      say: "The pack is in Brazil, so its checks use Brazil's rules on their own.",
      tail: 0.6,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const rules = page.getByRole("combobox", { name: "Rules", exact: true });
        await rules.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(rules, "Picked from the pack's country: Brazil ICA 100-40");
      },
    },
    ending({ cta, dataNote }),
  ];
}
