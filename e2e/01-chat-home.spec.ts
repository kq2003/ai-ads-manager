// End-to-end: new chat, sessions in the sidebar, research streaming in, reload, known stores, a site
// with no products, and the board panel (test cases 21, 23 part, 25, 31, 36, 37, 38 part, 40 part).
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const sessionRows = (page: Page) => page.locator("[data-session-id]");
const agentChat = (page: Page) => page.getByRole("region", { name: "Agent chat" });
/** The sidebar loads its list after the page; count only once it has. */
async function rowCount(page: Page) {
  await expect(sessionRows(page).first()).toBeVisible();
  return sessionRows(page).count();
}

test("the new-chat screen asks for the store first (36)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /which store are we making ads for/i })).toBeVisible();
  await expect(page.getByLabel("Store URL")).toBeVisible();
  for (const store of ["loopycases.com", "allbirds.com"]) {
    await expect(page.getByRole("button", { name: store })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "New chat" })).toBeVisible();
});

test("an example store starts a session: research streams in, the board panel opens, the sidebar lists it (23, 36)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "loopycases.com" }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Research https://loopycases.com")).toBeVisible();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
  await expect(page.getByTestId("board-panel").getByText(/\d{2,} products/).first()).toBeVisible();
  const id = page.url().split("/").at(-1)!;
  await expect(page.locator(`[data-session-id="${id}"]`)).toBeVisible();
  // Stop card 1: the brand kit card, with Loopy's logo (23).
  const card = page.getByRole("region", { name: "Brand kit card" });
  await expect(card.getByText("Is this your brand?")).toBeVisible();
  await expect(card.getByRole("img", { name: "Brand logo" })).toBeVisible();
  await expect(card.getByRole("combobox", { name: "Headings font" })).toContainText(/\S/);
});

test("the model titles the chat after the first exchange (37)", async ({ page }) => {
  await page.goto("/");
  const row = sessionRows(page).first();
  await expect(row).toContainText(/Loopy/i);
  await expect(row.getByRole("link")).not.toContainText(/^New chat ·/, { timeout: 60_000 });
});

test("the conversation survives a reload (21)", async ({ page }) => {
  await page.goto("/");
  await sessionRows(page).first().getByRole("link").click();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Research https://loopycases.com")).toBeVisible();
  await expect(page.getByText(/Read \d+ products from the Shopify feed/)).toBeVisible();
});

test("brand kit card: font dropdown in each font, color menu, growing text boxes, Suggest with AI (39)", async ({ page }) => {
  await page.goto("/");
  await sessionRows(page).first().getByRole("link").click();
  const card = page.getByRole("region", { name: "Brand kit card" });
  await expect(card).toBeVisible();

  // Fonts: a searchable dropdown; each option is drawn in its own font.
  await card.getByRole("combobox", { name: "Headings font" }).click();
  await page.getByRole("combobox", { name: "Search headings font" }).fill("Playfair");
  const option = page.getByRole("option", { name: "Playfair Display" });
  await expect(option.locator("span").first()).toHaveCSS("font-family", /Playfair Display/);
  await option.click();
  await expect(card.getByRole("combobox", { name: "Headings font" })).toHaveText("Playfair Display");

  // Add color: a menu with neutrals (and the logo's colors), not black by default.
  const colorsBefore = await card.getByRole("button", { name: /^Remove #/ }).count();
  await card.getByRole("button", { name: "Add color" }).click();
  await page.getByRole("button", { name: "Add #F5F1EA" }).click();
  await expect(card.getByRole("button", { name: /^Remove #/ })).toHaveCount(colorsBefore + 1);
  await expect(card.getByText("#F5F1EA")).toBeVisible();

  // Text boxes grow and scroll, with a character count.
  const audience = card.getByRole("textbox", { name: "Audience", exact: true });
  await audience.fill("x".repeat(190));
  await expect(card.getByText("190/200")).toBeVisible();
  const box = (await audience.boundingBox())!;
  expect(box.height).toBeGreaterThan(60);

  // Suggest with AI rewrites only that field.
  const name = await card.getByRole("textbox", { name: "Brand name", exact: true }).inputValue();
  await card.getByRole("textbox", { name: "Voice", exact: true }).fill("plain");
  await card.getByRole("button", { name: "Suggest voice with AI" }).click();
  await expect(card.getByRole("textbox", { name: "Voice", exact: true })).not.toHaveValue("plain", { timeout: 30_000 });
  await expect(card.getByRole("textbox", { name: "Brand name", exact: true })).toHaveValue(name);
});

test("Looks right saves the brand kit and the agent continues (23)", async ({ page }) => {
  await page.goto("/");
  await sessionRows(page).first().getByRole("link").click();
  const card = page.getByRole("region", { name: "Brand kit card" });
  await expect(card).toBeVisible();
  await card.getByRole("textbox", { name: "Voice", exact: true }).fill("playful, giftable, a little extra");
  await card.getByRole("button", { name: "Looks right" }).click();
  await expect(agentChat(page).getByText("Brand kit confirmed", { exact: true })).toBeVisible();
  const board = page.getByRole("region", { name: "Board" });
  await expect(board.getByText("brand kit confirmed").first()).toBeVisible();
  await board.getByRole("tab", { name: "Brand kit" }).click();
  await expect(board.getByText("playful, giftable, a little extra")).toBeVisible();
  await expect(board.getByText(/Shared by all chats for/)).toBeVisible();
  // Research again refreshes the catalog and keeps the confirmed brand kit.
  await board.getByRole("button", { name: "Research again" }).click();
  await expect(board.getByRole("status")).toContainText(/Updated: \d+ products/, { timeout: 90_000 });
  await expect(board.getByText("playful, giftable, a little extra")).toBeVisible();
  await expect(board.getByText("brand kit confirmed").first()).toBeVisible();
  // The stream continued with the tool result: the agent moves on to the campaign card.
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});

test("pasting a known store starts a new session without researching again (31, 36)", async ({ page }) => {
  await page.goto("/");
  const before = await rowCount(page);
  await page.getByLabel("Store URL").fill("https://www.loopycases.com/products/lace-floral");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(agentChat(page).getByText(/Let's make new ads for/)).toBeVisible();
  await expect(sessionRows(page)).toHaveCount(before + 1);
  await expect(agentChat(page).getByText("Research https://loopycases.com")).toHaveCount(0);
  await expect(page.getByTestId("board-panel")).toBeVisible();
});

test("one of your stores as a chip starts a new session too (36)", async ({ page }) => {
  await page.goto("/");
  const before = await rowCount(page);
  await page.getByLabel("Your stores").getByRole("button").first().click();
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(sessionRows(page)).toHaveCount(before + 1);
});

test("rename a chat from its ⋯ menu; it survives a reload (37)", async ({ page }) => {
  await page.goto("/");
  const row = sessionRows(page).first();
  await row.hover();
  await row.getByRole("button", { name: /Options for/ }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Chat name").fill("Holiday push");
  await page.getByLabel("Chat name").press("Enter");
  await expect(sessionRows(page).filter({ hasText: "Holiday push" })).toHaveCount(1);
  await page.reload();
  await expect(sessionRows(page).filter({ hasText: "Holiday push" })).toHaveCount(1);
});

test("a site with no products doesn't dead-end: the agent asks for product links (25)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Store URL").fill("example.com");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(page.getByText(/Found no products with photos/)).toBeVisible();
  await expect(agentChat(page).getByText(/product (page )?links?/i).last()).toBeVisible();
});

test("the sidebar filters by store (37)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Filter by store").click();
  await page.getByRole("option", { name: /example/i }).click();
  await expect(sessionRows(page)).toHaveCount(1);
  await expect(sessionRows(page).first()).toContainText(/example/i);
});

test("delete a chat after confirming; the store's other chats stay (37)", async ({ page }) => {
  await page.goto("/");
  const target = sessionRows(page).filter({ hasText: "Holiday push" });
  const before = await rowCount(page);
  await target.hover();
  await target.getByRole("button", { name: /Options for/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("dialog", { name: "Delete this chat?" })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sessionRows(page)).toHaveCount(before - 1);
  await expect(sessionRows(page).filter({ hasText: /Loopy/i }).first()).toBeVisible();
});

test("the board panel hides, shows, and resizes by dragging its edge (40 part)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await sessionRows(page).filter({ hasText: /Loopy/i }).first().getByRole("link").click();
  const panel = page.getByTestId("board-panel");
  await expect(panel).toBeVisible();
  await page.getByRole("button", { name: "Hide board" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Show board" }).click();
  await expect(panel).toBeVisible();
  const before = (await panel.boundingBox())!.width;
  const handle = (await page.getByRole("separator", { name: "Resize board" }).boundingBox())!;
  await page.mouse.move(handle.x + 2, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(handle.x - 150, handle.y + 200, { steps: 5 });
  await page.mouse.up();
  expect((await panel.boundingBox())!.width).toBeGreaterThan(before + 100);
});
