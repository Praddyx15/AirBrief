/**
 * Teaser 4, offline: every outside host is blocked (config `offline`), and the map, the terrain
 * and the checks still come, from the data pack and the API on this machine.
 *
 *   node record.mjs --story offline --format 4x5   → out/offline-4x5.mp4
 */

import { ending, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = { survey: "bengaluru_survey" };
export const PACKS = ["bengaluru"];
export const WHOLE = true;

const checkButton = (page) => page.getByRole("button", { name: "Check airspace", exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "No signal at the field? AirBrief doesn't need any.",
      speak: "No signal at the field? Air Brief doesn't need any.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: works offline",
          title: "No signal? No problem.",
          subtitle: "The map, the terrain and every check come from the data pack.",
        });
      },
    },
    {
      id: "map",
      say: "The internet is switched off here, and the map still draws, from the basemap inside the data pack.",
      tail: 0.3,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "survey", "airspace"), checkButton(page));
      },
      run: async ({ s, page }) => {
        await s.hold(0.4);
        await s.spotlight(mapCanvas(page), "Internet off: the basemap comes from the pack");
      },
    },
    {
      id: "check",
      say: "The checks run on your own machine, so the answers come anyway.",
      tail: 0.3,
      run: async ({ s, page }) => {
        const summary = page.getByRole("group", { name: "Airspace summary", exact: true });
        await startRun(s, page, checkButton(page), summary);
        await s.waitFor(summary);
        await s.hold(0.3);
        await s.spotlight(summary, "Checked offline, on this machine");
      },
    },
    {
      id: "geoid",
      say: "Even heights above the ellipsoid convert exactly now, with the geoid grid in the pack.",
      tail: 0.4,
      run: async ({ s, page }) => {
        const reference = page.getByRole("radiogroup", { name: "Height reference", exact: true }).first();
        await reference.scrollIntoViewIfNeeded();
        await s.click(reference.getByRole("radio", { name: "Ellipsoid (GNSS)", exact: true }));
        await s.hold(0.3);
        await s.spotlight(reference.locator(".."), "Ellipsoid heights, through the EGM2008 geoid");
      },
    },
    ending({ cta, dataNote }),
  ];
}
