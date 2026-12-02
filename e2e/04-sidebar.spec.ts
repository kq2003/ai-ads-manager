// End-to-end: the sessions sidebar (Kai, 12-02; test case 37). Runs last, on the sessions the other
// specs created: several Loopy chats and two example.com chats.
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const sessionRows = (page: Page) => page.locator("[data-session-id]");
/** The sidebar loads its list after the page; count only once it has. */
async function rowCount(page: Page) {
  await expect(sessionRows(page).first()).toBeVisible();
  return sessionRows(page).count();
}

test("every chat gets a title from the model after its first reply (37)", async ({ page }) => {
  await page.goto("/");
  await rowCount(page);
  await expect(sessionRows(page).getByRole("link").filter({ hasText: /^New chat ·/ })).toHaveCount(0, { timeout: 60_000 });
  await expect(sessionRows(page).filter({ hasText: /Loopy/i }).first()).toBeVisible();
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

test("the sidebar filters by store (37)", async ({ page }) => {
  await page.goto("/");
  await rowCount(page);
  await page.getByLabel("Filter by store").click();
  await page.getByRole("option", { name: /example domain/i }).click();
  await expect(sessionRows(page)).toHaveCount(2);
  for (const row of await sessionRows(page).all()) await expect(row).toContainText(/example domain/i);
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
