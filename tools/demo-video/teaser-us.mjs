/**
 * Teaser 2, US airspace: a survey in San Francisco under Part 107, the FAA UAS Facility Map
 * cells as zones with their ceilings, in feet.
 *
 *   node record.mjs --story us --format 4x5   → out/us-4x5.mp4
 */

import { uploadFile } from "./lib/app.mjs";
import { ending, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["sanfrancisco"];
export const WHOLE = true;

// a survey block by Lake Merced that crosses seven facility map ceilings, 0 to 400 ft
const AREA = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "San Francisco survey" },
      geometry: { type: "Polygon", coordinates: [[[-122.455, 37.7], [-122.435, 37.7], [-122.435, 37.715], [-122.455, 37.715], [-122.455, 37.7]]] },
    },
  ],
};

export async function setup(config) {
  return { area: await uploadFile(config.apiUrl, "san_francisco_survey.geojson", JSON.stringify(AREA)) };
}

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "Flying in the US? AirBrief now reads the FAA's own map.",
      speak: "Flying in the U S? Air Brief now reads the F A A's own map.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: US data packs",
          title: "Part 107, on the FAA's own grid.",
          subtitle: "UAS Facility Map ceilings and the Digital Obstacle File, in feet.",
        });
      },
    },
    {
      id: "grid",
      say: "Under Part 107, every facility map cell becomes a zone: authorisation needed, and the most the FAA may allow there.",
      speak: "Under Part one-oh-seven, every facility map cell becomes a zone. Authorisation needed, and the most the F A A may allow there.",
      tail: 0.3,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "area", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        const zones = page.getByRole("table", { name: /Zones touched by the planned flight/ });
        await startRun(s, page, checkButton(page), zones);
        await s.waitFor(zones);
        await s.hold(0.4);
        await s.spotlight(mapCanvas(page), "FAA UAS Facility Map cells and their ceilings");
      },
    },
    {
      id: "ceilings",
      say: "Plan to the Part 107 limit, and it shows every cell where the FAA would allow less.",
      speak: "Plan to the Part one-oh-seven limit, and it shows every cell where the F A A would allow less.",
      tail: 0.3,
      run: async ({ s, page }) => {
        const zones = page.getByRole("table", { name: /Zones touched by the planned flight/ });
        await zones.scrollIntoViewIfNeeded();
        await s.hold(0.3);
        await s.spotlight(zones, "Each cell's ceiling, against the height planned");
      },
    },
    ending({ cta, dataNote }),
  ];
}
