// End-to-end: the campaign card (Product & UX Design, step 4; Technical Design section 9, PR 6).
// Runs after 01-chat-home.spec.ts, which researched Loopy and confirmed its brand kit.
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

async function openLoopy(page: Page) {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  await expect(page).toHaveURL(/\/brands\//);
}

test("after the brand kit, the agent suggests a campaign; offer stays empty (32, UI)", async ({ page }) => {
  await openLoopy(page);
  const card = page.getByRole("region", { name: "Campaign card" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("list", { name: "Campaign products" }).getByRole("listitem").first()).toBeVisible();
  await expect(card.getByLabel("Name")).toHaveValue(/\S/);
  await expect(card.getByLabel("Offer (optional)")).toHaveValue("");
  await expect(card.getByLabel("Button text (CTA)")).toHaveValue(/\S/);
});

test("a product can be added from the catalog, and Generate 4 ads saves the campaign", async ({ page }) => {
  await openLoopy(page);
  const card = page.getByRole("region", { name: "Campaign card" });
  const chips = card.getByRole("list", { name: "Campaign products" }).getByRole("listitem");
  const before = await chips.count();
  if (before < 6) {
    await card.getByRole("button", { name: "Add from catalog" }).click();
    await card.getByLabel("Search the catalog").fill("lace");
    await card.getByRole("list", { name: "Catalog results" }).getByRole("button").first().click();
    await expect(chips).toHaveCount(before + 1);
  }
  await card.getByLabel("Name").fill("Holiday gifting");
  await card.getByRole("button", { name: "Generate 4 ads" }).click();

  const chat = page.getByRole("region", { name: "Agent chat" });
  await expect(chat.getByText("Campaign saved", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?campaign=[0-9a-f-]{36}$/);
  const board = page.getByRole("region", { name: "Board" });
  await expect(board.getByRole("combobox", { name: "Campaign" })).toContainText("Holiday gifting");

  // Generation (24, part): 4 tiles appear as generating, then fill in one by one with the image.
  const tiles = board.getByRole("list", { name: "Ads" }).getByRole("listitem");
  await expect(tiles).toHaveCount(4, { timeout: 90_000 });
  await expect(board.locator('[data-status="generating"]')).toHaveCount(0, { timeout: 180_000 });
  const drafts = board.locator('[data-status="draft"]');
  expect(await drafts.count()).toBeGreaterThanOrEqual(3);
  await expect(drafts.first().getByRole("img")).toBeVisible();
  await expect(chat.getByText(/Made \d of 4 ads/)).toBeVisible({ timeout: 60_000 });
});

test("the finished ads are still there after a reload (24, part)", async ({ page }) => {
  await openLoopy(page);
  const board = page.getByRole("region", { name: "Board" });
  await expect(board.getByRole("list", { name: "Ads" }).getByRole("listitem")).toHaveCount(4);
  await expect(board.locator('[data-status="draft"]').first().getByRole("img")).toBeVisible();
});

test("the Products tab lists and searches the catalog", async ({ page }) => {
  await openLoopy(page);
  const board = page.getByRole("region", { name: "Board" });
  await board.getByRole("tab", { name: /Products/ }).click();
  const grid = board.getByRole("list", { name: "Products" });
  await expect(grid.getByRole("listitem").first()).toBeVisible();
  await board.getByLabel("Search products").fill("lace");
  await expect(grid.getByRole("listitem").first()).toContainText(/lace/i);
});

test("New campaign asks the agent for another campaign card", async ({ page }) => {
  await openLoopy(page);
  await page.getByRole("region", { name: "Board" }).getByRole("button", { name: "New campaign" }).click();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText("Set up a new campaign")).toBeVisible();
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});
