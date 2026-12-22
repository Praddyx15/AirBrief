/**
 * Teaser 7, New Zealand's rules: a survey block in Frankton, next to Queenstown airport, inside the
 * 4 km band of CATI 101-1, and the rules picked from the pack's country.
 *
 *   node record.mjs --story nz --format 4x5   → out/nz-4x5.mp4
 *
 * Needs a Queenstown pack built with --iso3 NZL (it then names nz_part101):
 *   python -m seed.datapack --bbox=168.60,-45.08,168.82,-44.95 --name queenstown --iso3 NZL
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["queenstown"];

// a block in Frankton, about 1.5 km from the airport's boundary
const FRANKTON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Frankton survey" },
      geometry: { type: "Polygon", coordinates: [[[168.748, -45.012], [168.762, -45.012], [168.762, -45.003], [168.748, -45.003], [168.748, -45.012]]] },
    },
  ],
};

export async function setup(config) {
  return { frankton: await uploadFile(config.apiUrl, "frankton_survey.geojson", JSON.stringify(FRANKTON)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "New Zealand has its own drone rules. AirBrief knows them now.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: New Zealand",
          title: "New Zealand's rules, built in.",
          subtitle: "400 ft, and 4 km from every aerodrome's boundary.",
        });
      },
    },
    {
      id: "check",
      say: "A survey in Frankton, next to Queenstown airport. It's within four kilometres of the boundary, so it needs a qualified pilot and the tower's say-so.",
      speak: "A survey in Frankton, next to Queenstown airport. It's within four kilometres of the boundary, so it needs a qualified pilot, and the tower's say-so.",
      tail: 0.4,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "frankton", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        const bands = page.getByRole("region", { name: "Aerodrome bands", exact: true });
        await startRun(s, page, checkButton(page), bands);
        await s.waitFor(bands);
        await s.hold(0.3);
        await s.spotlight(bands, "Within 4 km of the boundary: permission needed");
      },
    },
    {
      id: "rules",
      say: "The pack is in New Zealand, so its checks use New Zealand's rules on their own.",
      tail: 0.6,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const rules = page.getByRole("combobox", { name: "Rules", exact: true });
        await rules.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(rules, "Picked from the pack's country: CATI 101-1");
      },
    },
    ending({ cta, dataNote }),
  ];
}
