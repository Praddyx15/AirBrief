/**
 * Teaser 1, rules per country: the same check in Bengaluru under India's rules and in Zurich
 * under the EU's, each data pack bringing its own.
 *
 *   node record.mjs --story rules --format 4x5   → out/rules-4x5.mp4
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = { survey: "bengaluru_survey" };
export const PACKS = ["bengaluru", "zurich"];

// a survey block at Zürich West: inside the control zone, next to a prison's zone
const ZURICH_WEST = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Zürich West survey" },
      geometry: { type: "Polygon", coordinates: [[[8.508, 47.378], [8.526, 47.378], [8.526, 47.39], [8.508, 47.39], [8.508, 47.378]]] },
    },
  ],
};

export async function setup(config) {
  return { zurich: await uploadFile(config.apiUrl, "zurich_west_survey.geojson", JSON.stringify(ZURICH_WEST)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "Drone rules change at the border. Your pre-flight check should too.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: rules per country",
          title: "Your country's rules. Not someone else's.",
          subtitle: "Each data pack brings the rules of the place it covers.",
        });
      },
    },
    {
      id: "india",
      say: "In Bengaluru, it's India's DGCA bands, measured from each airport.",
      speak: "In Bengaluru, it's India's D G C A bands, measured from each airport.",
      tail: 0.3,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "survey", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        const bands = page.getByRole("region", { name: "Aerodrome bands", exact: true });
        await startRun(s, page, checkButton(page), bands);
        await s.waitFor(bands);
        await s.hold(0.3);
        await s.spotlight(bands, "India: DGCA 2021 bands");
      },
    },
    {
      id: "zurich",
      say: "Over Zurich, it's the EU open category, with Switzerland's own zone file.",
      tail: 0.3,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "zurich", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        const zones = page.getByRole("table", { name: /Zones touched by the planned flight/ });
        await startRun(s, page, checkButton(page), zones);
        await s.waitFor(zones);
        await s.hold(0.3);
        await s.spotlight(zones, "Switzerland: FOCA zones, authorisation required");
      },
    },
    {
      id: "pack",
      say: "Nobody picks them by hand. The rules come with the map.",
      tail: 0.4,
      run: async ({ s, page }) => {
        const rules = page.getByRole("combobox", { name: "Rules", exact: true });
        await rules.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(rules, "Picked from the Zurich data pack");
      },
    },
    ending({ cta, dataNote }),
  ];
}
