/**
 * Teaser 3, landing candidates: where a drone could come down inside its contingency volume,
 * scored by slope, land cover and population, and the brief's containment section.
 *
 *   node record.mjs --story landing --format 4x5   → out/landing-4x5.mp4
 */

import { ending, mapCanvas, openWorkspace, startRun, view } from "./scenes.mjs";

export const FIXTURES = { survey: "bengaluru_survey" };
export const PACKS = ["bengaluru"];
export const WHOLE = true;

const assess = (page) => page.getByRole("button", { name: "Assess ground risk", exact: true });
const candidates = (page) => page.getByRole("table", { name: "Landing candidates in the contingency volume, best first" });

/**
 * @param {{ cta: string, dataNote: string }} info
 */
export function buildScenes({ cta, dataNote }) {
  return [
    {
      id: "hook",
      say: "If the motor quits over the city, where does it come down?",
      thumbnail: true,
      tail: 0.4,
      prepare: async ({ s }) => {
        await s.goto("/");
        await s.card({});
      },
      run: async ({ s }) => {
        await s.card({
          wordmark: "AirBrief",
          eyebrow: "New: landing candidates",
          title: "Know where it could come down.",
          subtitle: "Before take-off, not after.",
        });
      },
    },
    {
      id: "map",
      say: "AirBrief now looks inside the contingency volume, and finds the ten best places to put it down.",
      tail: 0.3,
      prepare: async ({ s, page, ids }) => {
        await openWorkspace(s, page, view(ids, "survey", "ground-risk"), assess(page));
      },
      run: async ({ s, page }) => {
        await startRun(s, page, assess(page), candidates(page));
        await s.waitFor(candidates(page), { factor: 8 });
        await s.hold(0.4);
        await s.spotlight(mapCanvas(page), "Ten landing candidates, numbered by score");
      },
    },
    {
      id: "reasons",
      say: "Each one is scored on slope, land cover and who lives nearby, with the reasons written out. Candidates for the pilot to judge, never called safe.",
      tail: 0.3,
      run: async ({ s, page }) => {
        const table = candidates(page);
        await table.scrollIntoViewIfNeeded();
        await s.hold(0.3);
        await s.spotlight(table, "Slope, land cover and population, for each one");
      },
    },
    {
      id: "brief",
      say: "And the brief gets a containment section that pulls it all together.",
      tail: 0.4,
      prepare: async ({ s, page, ids }) => {
        // the brief wants an airspace check of the same area too
        const check = page.getByRole("button", { name: "Check airspace", exact: true });
        await s.goto(view(ids, "survey", "airspace"), check);
        await check.click();
        await page.getByRole("group", { name: "Airspace summary", exact: true }).waitFor({ timeout: 180_000 });
        await s.goto(`/w/report?d=${encodeURIComponent(ids.survey)}&mode=brief`, page.getByRole("button", { name: "Create brief", exact: true }));
      },
      run: async ({ s, page }) => {
        await s.click(page.getByRole("button", { name: "Create brief", exact: true }));
        const preview = page.getByRole("region", { name: "Brief preview" });
        await s.waitFor(preview);
        await s.hidePointer();
        const section = preview.getByRole("heading", { name: /^Containment/ }).first();
        await section.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - 120, behavior: "smooth" }));
        await s.hold(0.8);
        await s.spotlight(section.locator("xpath=ancestor::section[1]"), "Buffer, landing candidates and line of sight, on one page");
      },
    },
    ending({ cta, dataNote }),
  ];
}
