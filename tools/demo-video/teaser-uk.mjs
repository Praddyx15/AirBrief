/**
 * Teaser 9, the UK's rules: a survey in Hounslow, under the runway protection zone east of
 * Heathrow, with the zone's own words on who gives permission, and the rules picked from the
 * pack's country.
 *
 *   node record.mjs --story uk --format 4x5   → out/uk-4x5.mp4
 *
 * Needs a Heathrow pack built with --iso3 GBR (it then fetches the NATS zones and names uk_caa):
 *   python -m seed.datapack --bbox=-0.55,51.42,-0.30,51.52 --name heathrow --iso3 GBR
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["heathrow"];

// a block in Hounslow, about 3 km east of the 27L threshold
const HOUNSLOW = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Hounslow survey" },
      geometry: { type: "Polygon", coordinates: [[[-0.392, 51.462], [-0.380, 51.462], [-0.380, 51.468], [-0.392, 51.468], [-0.392, 51.462]]] },
    },
  ],
};

export async function setup(config) {
  return { hounslow: await uploadFile(config.apiUrl, "hounslow_survey.geojson", JSON.stringify(HOUNSLOW)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "The UK doesn't draw circles around its airports. It publishes the zones as data, and AirBrief reads it now.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: the UK",
          title: "The UK's rules, built in.",
          subtitle: "120 m, and the Flight Restriction Zones NATS publishes every AIRAC cycle.",
        });
      },
    },
    {
      id: "check",
      say: "A survey in Hounslow, under the runway protection zone east of Heathrow. Flying here needs permission from Heathrow's air traffic control.",
      tail: 0.4,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "hounslow", "airspace"), checkButton(page));
        // two levels out, so the strip off the runway and the airport's end are in view
        for (let i = 0; i < 2; i++) {
          await page.getByRole("button", { name: "Zoom out", exact: true }).click();
          await page.waitForTimeout(400);
        }
        await s.tilesQuiet();
      },
      run: async ({ s, page }) => {
        const zones = page.getByRole("table", { name: /Zones touched by the planned flight/ });
        await startRun(s, page, checkButton(page), zones);
        await s.waitFor(zones);
        await s.hold(0.3);
        await s.spotlight(mapCanvas(page), "A Heathrow runway protection zone, from the NATS dataset");
      },
    },
    {
      id: "zones",
      say: "It's the zone of runway 27L, by name, and it needs permission at any height.",
      speak: "It's the zone of runway two seven left, by name, and it needs permission at any height.",
      tail: 0.4,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const zones = page.getByRole("table", { name: /Zones touched by the planned flight/ });
        await zones.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(zones, "Runway 27L's protection zone: permission needed");
      },
    },
    {
      id: "rules",
      say: "The pack is in the UK, so its checks use the UK's rules on their own.",
      tail: 0.6,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const rules = page.getByRole("combobox", { name: "Rules", exact: true });
        await rules.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(rules, "Picked from the pack's country: UK open category");
      },
    },
    ending({ cta, dataNote }),
  ];
}
