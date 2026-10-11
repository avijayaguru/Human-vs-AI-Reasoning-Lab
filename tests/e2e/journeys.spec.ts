import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { CONTENT_SENTINELS, SENTINELS, fillVenue, startChallenge, submit } from "./helpers";

test.describe("AT1: nothing protected before the lock", () => {
  test("API, page source and static assets contain no keys or baselines", async ({ page }) => {
    const id = await startChallenge(page, "accessible-venue");
    const res = await page.request.get(`/api/attempts/${id}/result`);
    expect(res.status()).toBe(409);
    const body = await res.text();
    for (const s of SENTINELS) expect(body).not.toContain(s);
    expect(res.headers()["cache-control"]).toContain("no-store");

    const html = await (await page.request.get(`/attempts/${id}`)).text();
    for (const s of SENTINELS) expect(html, `page source leaks "${s}"`).not.toContain(s);
    const catalog = await (await page.request.get("/api/problems")).text();
    for (const s of SENTINELS) expect(catalog).not.toContain(s);

    // Every client bundle and static file shipped to browsers.
    const files: string[] = [];
    const walk = (d: string) => fs.existsSync(d) && fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(".next/static");
    walk("public");
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      // Client code may name DTO fields (e.g. reviewed_explanation) — what must never ship is CONTENT.
      for (const s of CONTENT_SENTINELS) expect(text, `${f} leaks "${s}"`).not.toContain(s);
    }
  });
});

test("core journey: guest → draft → lock → answer check → comparison → revision", async ({ page }) => {
  const id = await startChallenge(page, "accessible-venue");
  await fillVenue(page);
  await expect(page.getByText(/Draft saved on this device/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Draft restored/)).toBeVisible();
  await expect(page.getByLabel(/Main approach/)).toHaveValue(/wheelchairs/);

  await submit(page);
  await expect(page.getByText("Simulated AI explanation.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Answer check" })).toBeVisible();
  await expect(page.getByText("Meets every requirement").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Requirement by requirement" })).toBeVisible();
  await expect(page.locator("mark").first()).toBeVisible();
  expect(await page.evaluate((k) => window.localStorage.getItem(k), `rl-draft:${id}`)).toBeNull();

  // Revision is separate; first response unchanged.
  await page.getByRole("button", { name: "Add a revised answer" }).click();
  await page.getByLabel("Summit Arts Loft").last().check();
  await page.getByRole("button", { name: "Save revision" }).click();
  await expect(page.getByText("Revision 1")).toBeVisible();
  const result = await (await page.request.get(`/api/attempts/${id}/result`)).json();
  expect(result.submission.final_answer).toEqual({ fields: { venue: "harbor" } });
  expect(result.revisions).toHaveLength(1);

  // Dispute a finding.
  await page.getByText(/All findings/).click();
  await page.getByRole("button", { name: "Dispute" }).first().click();
  await page.getByRole("button", { name: "Send dispute" }).click();
  await expect(page.getByText("Feedback sent").first()).toBeVisible();
});

test("AT2: another user cannot read, submit, reveal or revise", async ({ page, browser }) => {
  const id = await startChallenge(page, "study-room-week");
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await startChallenge(p2, "relay-order"); // user B has their own session
  expect((await p2.request.get(`/api/attempts/${id}/result`)).status()).toBe(404);
  const sub = await p2.request.post(`/api/attempts/${id}/submit`, { data: { final_answer: { fields: { mon: "chess", tue: "poetry", wed: "robotics" } }, main_approach: "stealing", idempotency_key: "attacker-key-1234" } });
  expect(sub.status()).toBe(404);
  expect((await p2.request.post(`/api/attempts/${id}/revision`, { data: { revised_answer: { fields: { mon: "chess", tue: "poetry", wed: "robotics" } } } })).status()).toBe(404);
  await p2.goto(`/attempts/${id}`);
  await expect(p2.getByRole("heading", { name: "Not found" })).toBeVisible();
  // Anonymous requests get nothing either.
  const anon = await browser.newContext();
  expect((await anon.request.get(`/api/attempts/${id}/result`)).status()).toBe(401);
  await other.close();
  await anon.close();
});

test("AT3 over HTTP: duplicate simultaneous submits lock once", async ({ page }) => {
  const id = await startChallenge(page, "volunteer-hours");
  const body = { final_answer: { fields: { line: "l3", fix: "a" } }, main_approach: "The loop starts at 1 so the first shift is skipped.", idempotency_key: "dup-key-abcdef123" };
  const responses = await Promise.all(Array.from({ length: 5 }, () => page.request.post(`/api/attempts/${id}/submit`, { data: body })));
  const statuses = responses.map((r) => r.status()).sort();
  expect(statuses.filter((s) => s === 201)).toHaveLength(1);
  expect(statuses.every((s) => s === 200 || s === 201)).toBe(true);
  const conflicting = await page.request.post(`/api/attempts/${id}/submit`, { data: { ...body, main_approach: "changed my mind", idempotency_key: "another-key-99999" } });
  expect(conflicting.status()).toBe(409);
  const result = await (await page.request.get(`/api/attempts/${id}/result`)).json();
  expect(result.submission.main_approach).toBe(body.main_approach);
});

test("input limits are enforced", async ({ page }) => {
  const id = await startChallenge(page, "earliest-shift");
  const big = await page.request.post(`/api/attempts/${id}/submit`, { data: { final_answer: { fields: { line: "l6", fix: "a" } }, main_approach: "x".repeat(20000), idempotency_key: "big-key-123456" } });
  expect(big.status()).toBe(413);
  const incomplete = await page.request.post(`/api/attempts/${id}/submit`, { data: { final_answer: { fields: { line: "l6" } }, main_approach: "Line 6 compares strings", idempotency_key: "inc-key-123456" } });
  expect(incomplete.status()).toBe(400);
});

test("AT11: keyboard-only journey", async ({ page }) => {
  await page.goto("/challenges/study-room-week");
  const start = page.getByRole("button", { name: "Start this challenge" });
  await start.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  if (await dialog.isVisible().catch(() => false)) {
    await page.getByLabel(/Process my responses/).focus();
    await page.keyboard.press("Space");
    await page.getByRole("button", { name: "Agree and start" }).focus();
    await page.keyboard.press("Enter");
  }
  await page.waitForURL(/\/attempts\//);
  for (const [day, club] of [["Monday", "Chess"], ["Tuesday", "Poetry"], ["Wednesday", "Robotics"]]) {
    const radio = page.getByRole("group", { name: day }).getByRole("radio", { name: club });
    await radio.focus();
    await page.keyboard.press("Space");
    await expect(radio).toBeChecked();
  }
  await page.getByLabel(/Main approach/).focus();
  await page.keyboard.type("Poetry can't be Wednesday and must follow Chess, so Chess Monday, Poetry Tuesday.");
  await page.getByRole("button", { name: "Submit first response" }).focus();
  await expect(page.getByRole("button", { name: "Submit first response" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button", { name: "Submit and lock" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your first response is saved")).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("status").first()).toBeAttached();
});

test("AT11: empty insights show no invented metrics", async ({ page }) => {
  await page.goto("/insights");
  await expect(page.getByRole("heading", { name: "No results published yet" })).toBeVisible();
  const main = await page.locator("main").innerText();
  expect(main).not.toMatch(/\b\d+\s*(participants|attempts|%)/i);
  const api = await (await page.request.get("/api/insights")).json();
  expect(api.releases).toEqual([]);
});

test("library filters and coming-soon categories have no solve button", async ({ page }) => {
  await page.goto("/challenges");
  await expect(page.getByText("12 challenges available")).toBeVisible();
  await page.getByRole("button", { name: "Debugging", exact: true }).click();
  await expect(page.getByText("4 challenges available")).toBeVisible();
  await page.getByRole("button", { name: /Chess/ }).click();
  await expect(page.getByText("0 challenges available")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coming soon" })).toBeVisible();
  await expect(page.getByRole("link", { name: /chess/i })).toHaveCount(0);
});

test("privacy: withdraw then delete everything", async ({ page }) => {
  const id = await startChallenge(page, "garden-plots");
  await page.goto("/activity");
  await expect(page.getByText("Garden plots", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText(/You’ve withdrawn from research use/)).toBeVisible();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await page.waitForURL(/\/\?deleted=1$/);
  expect((await page.request.get(`/api/attempts/${id}/result`)).status()).toBe(401);
  await page.goto("/activity");
  await expect(page.getByText(/haven’t started a session/)).toBeVisible();
});
