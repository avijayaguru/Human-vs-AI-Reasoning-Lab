import { expect, type Page } from "@playwright/test";

export async function startChallenge(page: Page, slug: string) {
  await page.goto(`/challenges/${slug}`);
  await page.getByRole("button", { name: "Start this challenge" }).click();
  const consent = page.getByRole("alertdialog");
  if (await consent.isVisible().catch(() => false)) {
    await page.getByLabel(/Process my responses/).check();
    await page.getByRole("button", { name: "Agree and start" }).click();
  }
  await page.waitForURL(/\/attempts\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

export async function fillVenue(page: Page) {
  await page.getByLabel("Harbor Community Center").check();
  await page.getByLabel(/Main approach/).fill("Westfield is over budget and Oak Street is too small. Two guests use wheelchairs, so Riverside Hall and Summit Arts Loft are out.");
  await page.getByLabel(/Other options you considered/).fill("Summit Arts Loft is cheapest");
}

export async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit first response" }).click();
  await page.getByRole("button", { name: "Submit and lock" }).click();
  await expect(page.getByText("Your first response is saved")).toBeVisible({ timeout: 15000 });
}

/** Distinctive private strings that must never reach a browser before the lock. */
export const SENTINELS = [
  "Harbor Community Center is the only venue that meets every requirement", // reviewed explanation
  "Summit Arts Loft is the cheapest remaining option at $380", // simulated AI baseline
  "expected_solutions",
  "reviewed_explanation",
  "constraint_cues",
];

/** Private content (not field names) that must never be in any static asset or client bundle. */
export const CONTENT_SENTINELS = [
  SENTINELS[0],
  SENTINELS[1],
  "Poetry cannot be on Wednesday, and Chess must come before Poetry, so Poetry cannot be on Monday", // reviewed explanation (logic)
  "expected_solutions",
  "constraint_cues",
  "edge_case_cues",
];
