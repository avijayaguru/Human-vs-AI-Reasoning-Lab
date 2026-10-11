import { expect, test } from "@playwright/test";
import { startChallenge } from "./helpers";

test("AT11: mobile journey uses tabs and has no horizontal page scroll", async ({ page }) => {
  await startChallenge(page, "average-empty-list");
  await expect(page.getByRole("tab", { name: "Problem" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Average of an empty list" })).toBeVisible();
  await page.getByRole("tab", { name: "Your response" }).click();
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await noOverflow()).toBeLessThanOrEqual(1);
  await page.getByLabel(/Which line produces/).selectOption("l6");
  await page.getByText("return scores.length > 0 ? total / scores.length : null;").click();
  await page.getByLabel(/Main approach/).fill("0 / 0 is NaN for an empty list; return null when the length is 0.");
  await page.getByRole("button", { name: "Submit first response" }).click();
  await page.getByRole("button", { name: "Submit and lock" }).click();
  await expect(page.getByText("Your first response is saved")).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("tab", { name: "AI explanation" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("no page scrolls sideways at phone width", async ({ page }) => {
  for (const path of ["/", "/challenges", "/challenges/accessible-venue", "/insights", "/privacy", "/activity"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(1);
  }
});
