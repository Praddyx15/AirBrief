/**
 * The full demo on real areas: three places in India that differ on purpose, each with its own
 * data pack built from public data, ending on the one-page brief.
 *
 *   node record.mjs --story eyrie-airbrief-demo [--draft]      → out/eyrie-airbrief-demo.mp4
 *   node record.mjs --story eyrie-airbrief-demo --format 4x5   → out/eyrie-airbrief-demo-4x5.mp4
 *
 * - Munnar (hills): line of sight from a pilot in the middle of a block at about 1,590 m.
 * - Mumbai (density): ground risk for a block over Dharavi.
 * - Delhi (airport): a block 6 km from the boundary of VIDP, inside the 5–8 km band; then the
 *   daylight for 6 January 2027 and the brief (those two analyses fit one A4 page).
 *
 * Needs three packs, each with its basemap (the recording blocks every host but this machine):
 *   python -m seed.datapack --bbox 77.00,28.48,77.22,28.66 --name delhi --iso3 IND
 *   python -m seed.datapack --bbox 72.80,18.98,72.92,19.14 --name mumbai --iso3 IND
 *   python -m seed.datapack --bbox 76.98,10.02,77.14,10.20 --name munnar --iso3 IND
 * The Delhi pack needs its aerodrome_perimeters layer (the band is measured from the boundary).
 */

import { uploadFile } from "./lib/app.mjs";
import { kpi, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = {};
export const PACKS = ["delhi", "mumbai", "munnar"];
// the brief collects the runs the Delhi scenes made
export const WHOLE = true;

const block = (name, w, s, e, n) => ({
  type: "Feature",
  properties: { name },
  geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
});
const collection = (...features) => JSON.stringify({ type: "FeatureCollection", features });

// a block in the hills just north of Munnar town, with the pilot in the middle of it
const MUNNAR = collection(block("Munnar survey", 77.05, 10.095, 77.062, 10.105), {
  type: "Feature",
  properties: { name: "Pilot" },
  geometry: { type: "Point", coordinates: [77.056, 10.1] },
});
// a block over Dharavi
const MUMBAI = collection(block("Dharavi block", 72.848, 19.037, 72.86, 19.047));
// the western edge of Delhi, 6.0 to 7.6 km from the mapped boundary of Indira Gandhi International Airport
const DELHI = collection(block("Delhi survey", 77.004, 28.585, 77.016, 28.594));

/** The day the environment scene checks, and its flight window (local time). */
const FLIGHT_DATE = "2027-01-06";
const WINDOW = ["09:00", "11:00"];

export async function setup(config, { health }) {
  const missing = PACKS.filter((name) => !health.datapacks.includes(name));
  if (missing.length) throw new Error(`Data pack(s) missing: ${missing.join(", ")}. Build them first (see the top of eyrie-airbrief-demo.mjs).`);
  return {
    munnar: await uploadFile(config.apiUrl, "munnar_survey.geojson", MUNNAR),
    mumbai: await uploadFile(config.apiUrl, "dharavi_block.geojson", MUMBAI),
    delhi: await uploadFile(config.apiUrl, "delhi_survey.geojson", DELHI),
  };
}

const button = (page, name) => page.getByRole("button", { name, exact: true });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "I ran AirBrief on three real places in India, using open public data. Here is what it found.",
      speak: "I ran Air Brief on three real places in India, using open public data. Here is what it found.",
      thumbnail: true,
      tail: 0.6,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "Full demo",
          title: "Three real places. Real data.",
          subtitle: "Hills, a dense city block and a major airport, each checked before the flight.",
          chips: ["Munnar: line of sight", "Mumbai: people below", "Delhi: airport band"],
          staggerMs: 260,
        });
      },
    },
    {
      id: "munnar",
      say: "First, a block in the hills above Munnar, in Kerala. From where the pilot stands, at almost sixteen hundred metres, the terrain hides a third of the area.",
      tail: 0.6,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "munnar", "line-of-sight"), button(page, "Check line of sight"));
      },
      run: async ({ s, page }) => {
        const seen = kpi(page, "Area in visual line of sight");
        await s.hold(0.4);
        await startRun(s, page, button(page, "Check line of sight"), seen);
        await s.waitFor(seen);
        await s.hold(0.5);
        await s.spotlight(mapCanvas(page), "Hatched: hidden from the pilot by the terrain");
        await s.hold(3.0);
        await s.spotlight(seen, "67% in sight, from the Copernicus 30 m terrain");
      },
    },
    {
      id: "mumbai",
      say: "Next, a block over Dharavi in Mumbai. The population data puts more than one hundred thousand people under the flight volume. That is the highest density band.",
      tail: 0.6,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "mumbai", "ground-risk"), button(page, "Assess ground risk"));
      },
      run: async ({ s, page }) => {
        const people = kpi(page, "People in footprint");
        await s.hold(0.4);
        await startRun(s, page, button(page, "Assess ground risk"), people);
        await s.waitFor(people);
        await s.hold(0.5);
        await s.spotlight(mapCanvas(page), "Flight area, contingency volume and ground risk buffer");
        await s.hold(2.4);
        await s.spotlight(people, "People under the volume, from WorldPop 2020");
        await s.hold(2.6);
        await s.spotlight(kpi(page, "Intrinsic ground risk class"), "Evidence for SORA 2.5, not the final class");
      },
    },
    {
      id: "delhi",
      say: "Then a block on the western edge of Delhi, six kilometres from the boundary of the airport. That is inside the five to eight kilometre band, so AirBrief says permission is needed, and tells you why.",
      speak: "Then a block on the western edge of Delhi, six kilometres from the boundary of the airport. That is inside the five to eight kilometre band, so Air Brief says permission is needed, and tells you why.",
      tail: 0.6,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "delhi", "airspace"), button(page, "Check airspace"));
      },
      run: async ({ s, page }) => {
        const verdict = page.getByRole("status").filter({ hasText: /^Airspace: (Pass|Caution|Fail)/ }).first();
        await s.hold(0.4);
        await startRun(s, page, button(page, "Check airspace"), verdict);
        await s.waitFor(verdict);
        await s.hold(0.4);
        // out and east, so the airport and its bands are in view with the block. The portrait
        // format's map is narrow: one more level out keeps both in view without moving east.
        const portrait = (page.viewportSize()?.width ?? 1536) < 1200;
        for (let i = 0; i < (portrait ? 4 : 3); i++) await s.click(button(page, "Zoom out"), { pause: 0.1 });
        for (let i = 0; i < (portrait ? 0 : 2); i++) await s.click(button(page, "Pan east"), { pause: 0.1 });
        await s.tilesQuiet();
        await s.hold(0.3);
        await s.spotlight(mapCanvas(page), "Bands measured from the airport's mapped boundary");
        await s.hold(2.6);
        await s.spotlight(verdict, "Indicative only, with the reason spelled out");
        await s.hold(2.2);
        await s.spotlight(page.getByRole("region", { name: "Aerodrome bands", exact: true }), "5 to 8 km from the boundary: permission needed");
      },
    },
    {
      id: "daylight",
      say: "It also works out sunrise, sunset and twilight for the day of the flight. I checked those against a second source, and they agree within half a minute.",
      tail: 0.6,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "delhi", "environment"), button(page, "Check environment"));
        await page.getByRole("textbox", { name: /^Date \(local\)/ }).fill(FLIGHT_DATE);
        await page.getByRole("textbox", { name: /^Start \(local\)/ }).fill(WINDOW[0]);
        await page.getByRole("textbox", { name: /^End \(local\)/ }).fill(WINDOW[1]);
      },
      run: async ({ s, page }) => {
        const dusk = kpi(page, "Civil dusk");
        await s.hold(0.4);
        await startRun(s, page, button(page, "Check environment"), dusk);
        await s.waitFor(dusk);
        await s.hold(0.5);
        await s.spotlight(kpi(page, "Sunrise"), "6 January 2027, local time");
        await s.hold(2.4);
        await s.spotlight(dusk, "Sunset and civil dusk too");
      },
    },
    {
      id: "brief",
      say: "Everything lands on a one page brief, with its data sources and their hashes. It never says go or no go. That decision stays with the pilot and the authority.",
      tail: 1.0,
      prepare: async ({ s, page, ids }) => {
        // the airspace check and the daylight of the two scenes before: two analyses fit one A4 page
        await s.goto(`/w/report?d=${encodeURIComponent(ids.delhi)}&mode=brief`, button(page, "Create brief"));
      },
      run: async ({ s, page }) => {
        await s.hold(0.4);
        await s.click(button(page, "Create brief"));
        const preview = page.getByRole("region", { name: "Brief preview" });
        await s.waitFor(preview);
        await preview.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await s.hold(0.6);
        await s.spotlight(preview, "One page: evidence, not authorisation");
        await s.hold(4.2);
        await s.clearSpotlight();
        await preview.evaluate((el) => el.scrollIntoView({ block: "end", behavior: "smooth" }));
        await s.hold(1.4);
        await s.spotlight(preview, "Provenance: every source, with its SHA-256");
      },
    },
    {
      id: "end",
      say: "AirBrief is free and open source, and it runs offline on your own machine. Try it on your own area, and tell me what it gets wrong.",
      speak: "Air Brief is free and open source, and it runs offline, on your own machine. Try it on your own area, and tell me what it gets wrong.",
      tail: 1.6,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          title: "Know before you fly.",
          subtitle: "Free and open source (MIT). Runs offline, with no account.",
          cta: `Try it free: ${cta}`,
          note: "Found something off? Comment, or open an issue.",
          footnote: `${dataNote} Results are indicative and do not replace official authorisation.`,
        });
      },
    },
  ];
}
