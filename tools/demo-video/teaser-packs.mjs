/**
 * Teaser 6, a data pack for anywhere: Mysuru has no pack, so the Layers panel offers to build one
 * for the view. Name, country, "Data for: Airspace", Build; the layers arrive (the wait plays sped
 * up), and the new pack's offline map and aerodrome rings appear in place.
 *
 * The build is real: the API (ALLOW_PACK_BUILDS, on in development) runs seed.datapack into its
 * DATAPACK_DIR, so it needs the internet and a few minutes, and the pack must not exist yet.
 *
 *   node record.mjs --story packs --format 4x5   → out/packs-4x5.mp4
 */

import { dataNote } from "./lib/app.mjs";
import { ending, mapCanvas, openWorkspace } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = [];
export const WHOLE = true;

const NAME = "mysuru";
const CENTRE = "12.3000, 76.6400";
// a build is minutes of downloads, more when Overpass is busy: on screen it takes this long
const BUILD_SECONDS = 3;

export async function setup(config) {
  const meta = await (await fetch(`${config.apiUrl}/api/meta/`)).json();
  if (!meta.pack_builds) throw new Error("The API does not build packs: run it in development or with ALLOW_PACK_BUILDS=true");
  if ((meta.datapacks ?? []).some((p) => p.name === NAME)) {
    throw new Error(`A pack named ${NAME} exists already; move it out of DATAPACK_DIR to record the build again`);
  }
  return {};
}

const rings = (page) => page.getByRole("region", { name: "Context layers" }).getByRole("switch", { name: /^Aerodrome zone rings/ });

/**
 * @param {{ cta: string, config: { apiUrl: string } }} info
 */
export function buildScenes({ cta, config }) {
  // the end card credits the pack built on screen, which only exists by then
  let end = ending({ cta, dataNote: "" });
  const dialog = (page) => page.getByRole("dialog");

  return [
    {
      id: "hook",
      say: "No data pack where you fly? Build one from the app.",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New",
          title: "A data pack for anywhere.",
          subtitle: "Pick the area, keep what your check needs, build it from the app.",
        });
      },
    },
    {
      id: "empty",
      say: "Mysuru has no pack yet, so there's nothing to check against. The Layers panel offers to build one for this view.",
      speak: "Mysore has no pack yet, so there's nothing to check against. The layers panel offers to build one, for this view.",
      tail: 0.6,
      prepare: async ({ s, page }) => {
        // at 4:5 the map is narrow and the plan tools are the compact ones: wait for the rail
        await openWorkspace(s, page, "/w/view?m=airspace", page.getByRole("navigation", { name: "Workspace modules" }));
        await page.keyboard.press("Control+k");
        const palette = page.getByRole("dialog", { name: "Command palette" });
        await palette.getByRole("combobox", { name: "Search commands" }).fill(CENTRE);
        await palette.getByRole("option", { name: /76\.64000° E/ }).first().click();
        await page.getByRole("region", { name: "Go to result" }).waitFor();
        // three levels out: about 0.25° across, a pack that builds in a few minutes
        for (let i = 0; i < 3; i++) {
          await page.getByRole("button", { name: "Zoom out", exact: true }).click();
          await page.waitForTimeout(400);
        }
        if (!(await rings(page).isChecked())) await rings(page).click();
        await page.getByRole("button", { name: "Build a data pack for this view" }).waitFor();
        await s.tilesQuiet();
      },
      run: async ({ s, page }) => {
        await s.hold(0.4);
        await s.spotlight(page.getByRole("region", { name: "Context layers" }).getByRole("status").first(), "No pack covers Mysuru");
      },
    },
    {
      id: "form",
      say: "Give it a name and a country, and keep only what your check needs.",
      tail: 0.4,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        await s.click(page.getByRole("button", { name: "Build a data pack for this view" }));
        const d = dialog(page);
        await s.waitFor(d.getByLabel("Pack name"), { speedUp: false });
        await page.keyboard.type(NAME, { delay: 90 });
        await s.click(d.getByLabel("Country, for population"), { pause: 0 });
        await page.keyboard.type("IND", { delay: 110 });
        await s.click(d.getByRole("combobox", { name: "Data for" }));
        await s.click(page.getByRole("option", { name: "Airspace", exact: true }));
        await s.spotlight(d.getByRole("group", { name: "Layers" }), "Airspace: terrain, obstacles, the offline map");
        await s.hold(0.8);
      },
    },
    {
      id: "build",
      say: "Build. Terrain, airports, obstacles and an offline map arrive one by one.",
      tail: 0.6,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        const d = dialog(page);
        await s.click(d.getByRole("button", { name: "Build", exact: true }));
        await s.waitFor(d.getByRole("heading", { name: `Building ${NAME}` }), { speedUp: false });
        await s.hold(0.6);
        await s.spotlight(d.getByRole("list", { name: "Layers" }), "Each layer as it arrives");
        const took = await s.waitFor(d.getByRole("heading", { name: `Pack ${NAME} is ready` }), { timeout: 1_200_000, fit: BUILD_SECONDS });
        await s.clearSpotlight();
        await s.spotlight(d.getByRole("list", { name: "Layers" }), `Built in ${Math.max(1, Math.round(took / 60))} min, on your own machine`);
      },
    },
    {
      id: "ready",
      say: "Done. The map and every check use it straight away, even offline.",
      tail: 1.4,
      run: async ({ s, page }) => {
        await s.clearSpotlight();
        await s.click(dialog(page).getByRole("button", { name: "Done", exact: true }));
        // the new pack answers the rings' request: "N features" instead of "no pack"
        await s.waitFor(page.getByRole("region", { name: "Context layers" }).getByRole("switch", { name: /^Aerodrome zone rings .*\d+ features?$/ }));
        await s.tilesQuiet();
        await s.hold(0.3);
        await s.spotlight(mapCanvas(page), "Mysuru's own pack: map, terrain, airport rings");
      },
    },
    {
      ...end,
      prepare: async (ctx) => {
        const meta = await (await fetch(`${config.apiUrl}/api/meta/`)).json();
        end = ending({ cta, dataNote: dataNote(meta, { datapacks: [NAME] }, { basemap: "pmtiles" }) });
        await end.prepare(ctx);
      },
      run: (ctx) => end.run(ctx),
    },
  ];
}
