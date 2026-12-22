/**
 * Teaser 5, place names offline (1.1): every outside host is blocked (config `offline`), and the
 * pack's map still names its towns, roads and parks, from the fonts kept beside the packs.
 *
 *   node record.mjs --story places --format 4x5   → out/places-4x5.mp4
 */

import { ending, mapCanvas, openWorkspace, view } from "./scenes.mjs";

export const FIXTURES = { survey: "bengaluru_survey" };
export const PACKS = ["bengaluru"];
export const WHOLE = true;

// wheel zoom toward a point of the map, as a fraction of its width and height
async function zoom(s, page, ticks, [fx, fy] = [0.5, 0.5]) {
  const box = await mapCanvas(page).boundingBox();
  await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
  for (let i = 0; i < Math.abs(ticks); i++) {
    await page.mouse.wheel(0, ticks > 0 ? 120 : -120);
    await s.hold(0.12);
  }
  await s.tilesQuiet();
}

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "AirBrief's offline map can read you the names now.",
      speak: "Air Brief's offline map can read you the names now.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New in 1.1",
          title: "Place names, even offline.",
          subtitle: "Towns, roads, rivers and parks on the map, with no internet.",
        });
      },
    },
    {
      id: "map",
      say: "The internet is off here. Towns, roads and parks are still named, from fonts kept beside your data packs.",
      tail: 1.2,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "survey", "airspace"), page.getByRole("button", { name: "Check airspace", exact: true }));
        // the map gets the whole width: at 4:5 the side panels leave it too narrow to read the names
        await page.getByRole("button", { name: "Hide layers and features", exact: true }).click();
        await page.getByRole("button", { name: "Hide inspector", exact: true }).click();
        await s.tilesQuiet();
      },
      run: async ({ s, page }) => {
        await zoom(s, page, 3);
        await s.hold(0.4);
        await s.spotlight(mapCanvas(page), "Internet off: the names come from the pack's folder");
      },
    },
    {
      id: "streets",
      say: "Zoom in, and the streets have names too. A map you can brief from, wherever you fly.",
      tail: 1.2,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        // toward the named layouts north-east of the survey area, not under its fill
        await zoom(s, page, -4, [0.78, 0.2]);
        await s.hold(0.5);
        await s.spotlight(mapCanvas(page), "Street names, at every zoom");
      },
    },
    ending({ cta, dataNote }),
  ];
}
