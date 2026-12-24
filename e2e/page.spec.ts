import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const title = (page: Page) => page.locator("h1");
const clean = async (page: Page) => {
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
};
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(title(page)).toHaveText("Found both marks", { timeout: 25_000 });
});

test("the first view finds both marks and passes the accessibility check", async ({ page }) => {
  await expect(page.locator(".proof li")).toHaveCount(2);
  await clean(page);
});
test("a person can add a mark, and the detector finds it", async ({ page }) => {
  await page.getByRole("button", { name: "Quilt" }).click();
  await expect(title(page)).toContainText("Damage this quilt");
  await clean(page);
  await page.getByRole("button", { name: "Chip" }).click();
  const box = await page.locator(".photo").boundingBox();
  if (!box) throw new Error("no photo");
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.5);
  await expect(title(page)).toHaveText("One mark added");
  await page.getByRole("button", { name: "Take the second photo" }).click();
  await expect(title(page)).toHaveText("Found the mark", { timeout: 25_000 });
});
test("an undamaged object raises no alarm", async ({ page }) => {
  await page.getByRole("button", { name: "Leather box" }).click();
  await page.getByRole("button", { name: "Take the second photo" }).click();
  await expect(title(page)).toHaveText("Nothing new, and it knows", { timeout: 25_000 });
});
test("two uploads of different things are refused", async ({ page }) => {
  await page.getByRole("button", { name: "Use my own two photos" }).click();
  await page.getByLabel("First photo", { exact: true }).setInputFiles("bench/148803.jpg");
  await page.getByLabel("Second photo", { exact: true }).setInputFiles("bench/161699.jpg");
  await expect(title(page)).toHaveText("These photos do not match", { timeout: 25_000 });
  await clean(page);
});
test("a file that is not a photo gets a plain message", async ({ page }) => {
  await page.getByRole("button", { name: "Use my own two photos" }).click();
  await page.getByLabel("First photo", { exact: true }).setInputFiles("package.json");
  await expect(page.getByText("could not be opened as a photo")).toBeVisible();
});
test("the report saves with the person's decision", async ({ page }) => {
  await page.getByRole("button", { name: "New damage" }).first().click();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save the report" }).click();
  expect((await file).suggestedFilename()).toBe("condition-report.png");
});
