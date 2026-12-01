// End-to-end: home, research streaming in, reload, existing store, a site with no products
// (test cases 21, 23 (research part), 25 and 31 in Technical Design section 8).
import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

test("home shows the URL box and example stores (23, part)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /turn your store into ads/i })).toBeVisible();
  await expect(page.getByLabel("Store URL")).toBeVisible();
  for (const store of ["loopycases.com", "allbirds.com"]) {
    await expect(page.getByRole("button", { name: store })).toBeVisible();
  }
});

test("clicking an example researches the store and streams progress into the chat (23, part)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "loopycases.com" }).click();
  await expect(page).toHaveURL(/\/brands\/[0-9a-f-]{36}$/);

  // The first message starts research; a progress line appears, then the result line.
  await expect(page.getByText("Research https://loopycases.com")).toBeVisible();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
  // The board picks up the researched brand and its catalog once the response ends.
  await expect(page.getByRole("region", { name: "Board" }).getByText(/\d{2,} products/).first()).toBeVisible();
  // Stop card 1: the brand kit card, with Loopy's logo (23).
  const card = page.getByRole("region", { name: "Brand kit card" });
  await expect(card.getByText("Is this your brand?")).toBeVisible();
  await expect(card.getByRole("img", { name: "Brand logo" })).toBeVisible();
  await expect(card.getByLabel("Headings font")).toHaveValue(/\S/);
});

test("the conversation survives a reload (21)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Research https://loopycases.com")).toBeVisible();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
});

test("Looks right saves the brand kit and the agent continues (23)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  const card = page.getByRole("region", { name: "Brand kit card" });
  await expect(card).toBeVisible();
  await card.getByLabel("Voice").fill("playful, giftable, a little extra");
  await card.getByRole("button", { name: "Looks right" }).click();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText("Brand kit confirmed", { exact: true })).toBeVisible();
  const board = page.getByRole("region", { name: "Board" });
  await expect(board.getByText("brand kit confirmed").first()).toBeVisible();
  await board.getByRole("tab", { name: "Brand kit" }).click();
  await expect(board.getByText("playful, giftable, a little extra")).toBeVisible();
  // The stream continued with the tool result: the agent moves on to the campaign card.
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});

test("pasting a store that already exists opens its workspace (31)", async ({ page }) => {
  await page.goto("/");
  const firstUrl = await page.getByRole("link", { name: /loopy/i }).first().getAttribute("href");
  await page.getByLabel("Store URL").fill("https://www.loopycases.com/products/lace-floral");
  await page.getByRole("button", { name: "Research store" }).click();
  await expect(page).toHaveURL(new RegExp(`${firstUrl}$`));
  // No second research run: the original conversation is shown.
  await expect(page.getByText("Research https://loopycases.com")).toHaveCount(1);
});

test("a site with no products doesn't dead-end: the agent asks for product links (25)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Store URL").fill("example.com");
  await page.getByRole("button", { name: "Research store" }).click();
  await expect(page).toHaveURL(/\/brands\//);
  await expect(page.getByText(/Found no products with photos/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText(/product (page )?links?/i).last()).toBeVisible();
});
