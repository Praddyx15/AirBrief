import { expect, test } from "@playwright/test";
import { openSample } from "./helpers";

/**
 * The offline basemap (docs/features/offline.md): with every outside host blocked, the map still
 * draws from the data pack's basemap, read in byte ranges from the API.
 */

test("the offline basemap draws with outside hosts blocked", async ({ page, context }) => {
  await context.route((url) => !["localhost", "127.0.0.1"].includes(url.hostname), (route) => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem("airbrief-settings", JSON.stringify({ state: { units: "metric", basemap: "pmtiles" }, version: 1 }));
  });
  const ranges: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/datapacks/demo/basemap")) ranges.push(r.headers()["range"] ?? "");
  });

  await openSample(page, "Bengaluru survey");
  // the archive's header and directory, then tiles
  await expect.poll(() => ranges.length, { timeout: 30_000 }).toBeGreaterThan(2);
  expect(ranges.every((r) => r.startsWith("bytes="))).toBe(true);
  await expect(page.getByText("No data pack has an offline basemap")).toHaveCount(0);
  await expect(page.getByText(/© OpenStreetMap/).first()).toBeAttached();
});

// a 1×1 transparent PNG, the smallest sprite sheet MapLibre accepts
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test("with place names installed, the offline map takes its sprite from the API", async ({ page, context }) => {
  await context.route((url) => !["localhost", "127.0.0.1"].includes(url.hostname), (route) => route.abort());
  await page.route("**/api/meta/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), basemap_labels: true } });
  });
  const asked: string[] = [];
  await page.route("**/api/basemap-assets/**", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname);
    const png = url.pathname.endsWith(".png");
    return route.fulfill({ contentType: png ? "image/png" : "application/json", body: png ? PIXEL : "{}" });
  });
  await page.addInitScript(() => {
    localStorage.setItem("airbrief-settings", JSON.stringify({ state: { units: "metric", basemap: "pmtiles" }, version: 1 }));
  });

  await openSample(page, "Bengaluru survey");
  await expect.poll(() => asked.some((p) => /\/api\/basemap-assets\/sprites\/v4\/dark(@2x)?\.json$/.test(p)), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText("No data pack has an offline basemap")).toHaveCount(0);
});
