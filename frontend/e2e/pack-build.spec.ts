import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations, openSample } from "./helpers";

/**
 * Building a data pack from the app (docs/data-guide.md, "From the app"). The build endpoints are
 * answered here: a real build downloads hundreds of megabytes.
 */

async function stubBuilds(page: Page): Promise<{ posted: () => Record<string, unknown> | null }> {
  let posted: Record<string, unknown> | null = null;
  let polls = 0;
  await page.route("**/api/meta/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), pack_builds: true } });
  });
  await page.route("**/api/datapacks/build/", async (route) => {
    const method = route.request().method();
    const base = { name: "bengaluru-east", bbox: [77.6, 12.9, 77.7, 13.0], started_at: "2026-11-17T04:00:00Z", log: ["[aerodromes] ..."] };
    if (method === "POST") {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ status: 202, json: { ...base, state: "running", layers: { aerodromes: "running" }, finished_at: null } });
    }
    if (!posted) return route.fulfill({ json: null });
    polls += 1;
    if (polls < 3) {
      return route.fulfill({ json: { ...base, state: "running", layers: { aerodromes: "done", dem: "running" }, finished_at: null } });
    }
    return route.fulfill({
      json: {
        ...base,
        state: "done",
        layers: { aerodromes: "done", dem: "done", geoid: "done", population: "skipped", basemap: "done", obstacles: "done", water: "failed" },
        log: [...base.log, "[water] FAILED: Overpass did not answer"],
        finished_at: "2026-11-17T04:03:00Z",
      },
    });
  });
  return { posted: () => posted };
}

test("a pack is built for the area in view, with only what the check needs", async ({ page }) => {
  const builds = await stubBuilds(page);
  await openSample(page, "Bengaluru survey");

  const layers = page.getByRole("complementary", { name: "Layers and features" });
  await layers.getByRole("button", { name: /^Context layers/ }).click();
  await layers.getByRole("button", { name: "Build a data pack…" }).click();

  // its name follows the title, which becomes "Building …"
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Build a data pack");
  await expect(dialog.getByText(/^[\d.]+° × [\d.]+°/)).toBeVisible();
  await dialog.getByRole("button", { name: "Build" }).click();
  await expect(dialog.getByText(/^Use letters, digits/)).toBeVisible();

  await dialog.getByLabel("Pack name").fill("bengaluru-east");
  await dialog.getByLabel("Country, for population").fill("ind");
  await dialog.getByRole("combobox", { name: "Data for" }).click();
  await page.getByRole("option", { name: "Airspace" }).click();
  await expect(dialog.getByRole("switch", { name: /^Population/ })).not.toBeChecked();
  await expect(dialog.getByRole("switch", { name: /^Obstacles/ })).toBeChecked();
  await expect(dialog.getByRole("switch", { name: /^Offline map/ })).toBeChecked();
  await expectNoSeriousA11yViolations(page);

  await dialog.getByRole("button", { name: "Build" }).click();
  await expect(dialog.getByRole("heading", { name: "Building bengaluru-east" })).toBeVisible();
  await expect(dialog.getByRole("status").getByText(/layers? done; fetching Terrain \(DEM\)|^Fetching/)).toBeVisible();
  const body = builds.posted();
  expect(body).toMatchObject({ name: "bengaluru-east", iso3: "IND", lite: false });
  expect(body?.skip).toEqual(["population", "water", "landcover", "assemblies", "power", "pois"]);
  const bbox = body?.bbox as number[];
  expect(bbox[2]! - bbox[0]!).toBeLessThanOrEqual(2);

  await expect(dialog.getByRole("heading", { name: "Pack bengaluru-east is ready" })).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("Not fetched: Water.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Layers" }).getByText("Left out")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("?plan=pack and the palette open it; an area over 2° is refused before anything is sent", async ({ page }) => {
  const builds = await stubBuilds(page);
  await page.goto("/w/view?plan=pack");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Build a data pack");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // two levels out: four times the opening view, about 4° across
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox", { name: "Search commands" }).fill("build a data pack");
  await palette.getByRole("option", { name: "Build a data pack…" }).click();
  await expect(dialog.getByText(/one pack covers at most 2° × 2°/)).toBeVisible();
  await dialog.getByLabel("Pack name").fill("too-wide");
  await dialog.getByRole("button", { name: "Build" }).click();
  expect(builds.posted()).toBeNull();
});
