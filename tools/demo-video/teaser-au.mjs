/**
 * Teaser 8, Australia's rules: a survey block in Tempe, just north of Sydney airport, inside the
 * no-fly zone 3 NM around a controlled aerodrome, and the rules picked from the pack's country.
 *
 *   node record.mjs --story au --format 4x5   → out/au-4x5.mp4
 *
 * Needs a Sydney pack built with --iso3 AUS (it then names au_part101):
 *   python -m seed.datapack --bbox=151.05,-34.02,151.25,-33.88 --name sydney --iso3 AUS
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["sydney"];

// a block in Tempe, about 2 km north of the airport's boundary
const TEMPE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Tempe survey" },
      geometry: { type: "Polygon", coordinates: [[[151.160, -33.922], [151.175, -33.922], [151.175, -33.912], [151.160, -33.912], [151.160, -33.922]]] },
    },
  ],
};

export async function setup(config) {
  return { tempe: await uploadFile(config.apiUrl, "tempe_survey.geojson", JSON.stringify(TEMPE)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "Australia draws its drone limits in nautical miles. AirBrief knows them now.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: Australia",
          title: "Australia's rules, built in.",
          subtitle: "400 ft, and no flying 3 NM around its 42 controlled aerodromes.",
        });
      },
    },
    {
      id: "check",
      say: "A survey in Tempe, just north of Sydney airport. It's inside the three nautical mile no-fly zone, so a drone over 250 grams can't go there.",
      speak: "A survey in Tempe, just north of Sydney airport. It's inside the three nautical mile no-fly zone, so a drone over two hundred and fifty grams can't go there.",
      tail: 0.4,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "tempe", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        const bands = page.getByRole("region", { name: "Aerodrome bands", exact: true });
        await startRun(s, page, checkButton(page), bands);
        await s.waitFor(bands);
        await s.hold(0.3);
        await s.spotlight(bands, "No-fly zone of a controlled aerodrome");
      },
    },
    {
      id: "rules",
      say: "The pack is in Australia, so its checks use Australia's rules on their own.",
      tail: 0.6,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const rules = page.getByRole("combobox", { name: "Rules", exact: true });
        await rules.scrollIntoViewIfNeeded();
        await s.hold(0.2);
        await s.spotlight(rules, "Picked from the pack's country: CASR Part 101");
      },
    },
    ending({ cta, dataNote }),
  ];
}
