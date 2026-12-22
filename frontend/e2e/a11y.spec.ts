import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations, openSample } from "./helpers";

/**
 * Every page in both themes, and a check run by keyboard alone. The module panels are checked
 * after a run in their own specs, in the dark theme; here they get the light one.
 */

const PAGES: [string, (page: Page) => Locator][] = [
  ["/", (p) => p.getByRole("heading", { level: 1 })],
  ["/w", (p) => p.getByRole("button", { name: "Open sample Bengaluru survey", exact: true })],
  ["/settings", (p) => p.getByRole("heading", { level: 1 })],
  ["/no-such-page", (p) => p.getByText("Page not found")],
  [`/w/report?brief=${"0".repeat(64)}`, (p) => p.getByText("This brief was not made in this browser")],
];

for (const theme of ["dark", "light"]) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem("theme", t), theme);
    });

    for (const [path, ready] of PAGES) {
      test(`${path} has no serious violations`, async ({ page }) => {
        await page.goto(path);
        await expect(ready(page).first()).toBeVisible();
        await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
        await expectNoSeriousA11yViolations(page);
      });
    }
  });
}

test.describe("light theme, after a run", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("theme", "light"));
  });

  test("airspace results and their report", async ({ page }) => {
    await openSample(page, "Bengaluru survey");
    await page.getByRole("navigation", { name: "Workspace modules" }).getByRole("link", { name: /Airspace/ }).click();
    await page.getByRole("button", { name: "Check airspace" }).click();
    await expect(page.getByText(/Airspace: (Pass|Caution|Fail)/)).toBeVisible({ timeout: 90_000 });
    await expectNoSeriousA11yViolations(page);

    const a = new URL(page.url()).searchParams.get("a");
    expect(a).toBeTruthy();
    await page.goto(`/w/report?a=${a}`);
    await expect(page.getByRole("button", { name: /Print/ }).first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("ground risk with its landing candidates", async ({ page }) => {
    await openSample(page, "Bengaluru survey");
    await page.getByRole("navigation", { name: "Workspace modules" }).getByRole("link", { name: /Ground risk/ }).click();
    await page.getByRole("button", { name: "Assess ground risk" }).click();
    await expect(page.getByRole("group", { name: "Ground risk summary" })).toBeVisible({ timeout: 90_000 });
    await expectNoSeriousA11yViolations(page);
  });
});

async function tabTo(page: Page, target: Locator, max = 120): Promise<void> {
  await target.waitFor();
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`not reached in ${max} presses of Tab`);
}

test("a sample, a module and a check, by keyboard alone", async ({ page }) => {
  await page.goto("/w");
  await tabTo(page, page.getByRole("button", { name: "Open sample Bengaluru survey", exact: true }));
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/w\/view/);

  await tabTo(page, page.getByRole("navigation", { name: "Workspace modules" }).getByRole("link", { name: /Airspace/ }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "Check airspace" }));
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Airspace: (Pass|Caution|Fail)/)).toBeVisible({ timeout: 90_000 });
});
