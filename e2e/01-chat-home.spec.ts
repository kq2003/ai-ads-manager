// End-to-end: new chat, research streaming in, reload, a known store in a new chat, a site with no
// products (test cases 21, 23 (research part), 25 and 36 in Technical Design section 8).
import { expect, test } from "@playwright/test";
import { openStore } from "./helpers";

const LOOPY = "https://loopycases.com";

test.describe.configure({ mode: "serial" });

test("new chat asks for the store first: URL box and example stores (23, part)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /which store are we making ads for/i })).toBeVisible();
  await expect(page.getByLabel("Store URL")).toBeVisible();
  for (const store of ["loopycases.com", "allbirds.com"]) {
    await expect(page.getByRole("button", { name: store })).toBeVisible();
  }
});

test("clicking an example researches the store and streams progress into the chat (23, part)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "loopycases.com" }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);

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
  await openStore(page, LOOPY);
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Research https://loopycases.com")).toBeVisible();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
});

test("Looks right saves the brand kit and the agent continues (23)", async ({ page }) => {
  await openStore(page, LOOPY);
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

test("a known store in a new chat starts a new session and skips research (36)", async ({ page }) => {
  await openStore(page, LOOPY);
  const firstSession = page.url();
  await page.goto("/");
  await page.getByLabel("Store URL").fill("https://www.loopycases.com/products/lace-floral");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toBe(firstSession);
  // No second research run: the new chat goes straight to new ads with the confirmed brand kit.
  const chat = page.getByRole("region", { name: "Agent chat" });
  await expect(chat.getByText(/Let's make new ads for/)).toBeVisible();
  await expect(chat.getByText(/Research https:\/\//)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});

test("your stores appear as chips on the new chat screen (36)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Your stores").getByRole("button", { name: /loopy/i })).toBeVisible();
});

test("a site with no products doesn't dead-end: the agent asks for product links (25)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Store URL").fill("example.com");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(page.getByText(/Found no products with photos/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText(/product (page )?links?|links to (your )?product pages?/i).last()).toBeVisible();
});

test("a new chat for a store whose research found no products researches it again, not stuck (review finding)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your stores").getByRole("button", { name: /example domain/i }).click();
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(page.getByText("Research https://example.com")).toBeVisible();
  await expect(page.getByText(/Found no products with photos/)).toBeVisible();
});
