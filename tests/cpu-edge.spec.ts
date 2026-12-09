import { expect, test } from "@playwright/test";

/**
 * CPU / Edge tab on the Deploy page. Read-only: it opens the tab, the dialogs
 * and the empty/listed states. It never starts a benchmark, adds a machine or
 * creates a download link, so it is safe to run against a live box.
 */
const BASE = process.env.BASE_URL ?? "http://10.17.254.27:3000";

test.describe("Deploy / CPU / Edge", () => {
  test("opens without an error and offers the actions", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.goto(`${BASE}/deploy?tab=edge`, { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /Run benchmark/ })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("button", { name: /Paste result/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Add machine/ })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/application error|something went wrong/i);
    expect(pageErrors).toEqual([]);
  });

  test("the run dialog opens and closes", async ({ page }) => {
    await page.goto(`${BASE}/deploy?tab=edge`, { waitUntil: "networkidle" });
    const run = page.getByRole("button", { name: /Run benchmark/ });
    await expect(run).toBeVisible({ timeout: 25_000 });
    if (await run.isDisabled()) test.skip(); // deployer not configured on this box
    await run.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("the tab is reachable from the Deploy tab bar", async ({ page }) => {
    await page.goto(`${BASE}/deploy`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "CPU / Edge" }).click();
    await expect(page).toHaveURL(/tab=edge/);
    await expect(page.getByRole("button", { name: /Add machine/ })).toBeVisible({ timeout: 25_000 });
  });
});
