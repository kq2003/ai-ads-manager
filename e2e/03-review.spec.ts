// End-to-end: the review drawer (Product & UX Design, steps 6–8; test cases 24 and 33).
// Runs after 02-campaign.spec.ts, which generated Loopy's "Holiday gifting" ads.
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

function localDb() {
  const status = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" })) as Record<string, string>;
  return createClient(status.API_URL, status.SECRET_KEY, { auth: { persistSession: false } });
}

async function openFirstAd(page: Page) {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  const board = page.getByRole("region", { name: "Board" });
  const tile = board.locator('[data-status="draft"], [data-status="approved"]').first();
  await expect(tile).toBeVisible();
  const label = await tile.getAttribute("aria-label");
  await tile.getByRole("button").click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Ad preview")).toBeVisible();
  return { drawer, label };
}

test("the drawer shows the ad with safe zones, and a text edit redraws it without a new image", async ({ page }) => {
  const { drawer } = await openFirstAd(page);
  await expect(drawer.getByTestId("safe-zone-top")).toBeVisible();
  await drawer.getByRole("radio", { name: "off" }).check();
  await expect(drawer.getByTestId("safe-zone-top")).toHaveCount(0);

  const image = drawer.getByLabel("Ad preview").getByRole("img");
  const before = await image.getAttribute("src");
  await drawer.getByLabel("Headline").fill("Gift the glow");
  await drawer.getByRole("button", { name: "Save text" }).click();
  await expect(image).not.toHaveAttribute("src", before!, { timeout: 30_000 });
  await expect(image).toHaveAttribute("alt", "Ad: Gift the glow");
});

test("approve one ad; after a reload it's still approved (24)", async ({ page }) => {
  const { drawer } = await openFirstAd(page);
  await drawer.getByRole("button", { name: "Approve" }).click();
  await expect(drawer.getByText("approved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Board" }).locator('[data-status="approved"]')).toHaveCount(1);
});

test("Download approved gives a zip with the approved ad", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  const button = page.getByRole("region", { name: "Board" }).getByRole("button", { name: /Download approved \(1\)/ });
  await expect(button).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^approved-ads-\d{4}-\d{2}-\d{2}\.zip$/);
});

test("feedback + Regenerate makes v2 next to v1, labelled with the feedback; v1 unchanged; v2's parent is v1 (33)", async ({ page }) => {
  const { drawer } = await openFirstAd(page);
  const variants = drawer.getByRole("list", { name: "Variants" }).getByRole("listitem");
  const v1Text = await variants.first().innerText();
  await drawer.getByLabel("Feedback for a new version").fill("warmer light, bigger case");
  await drawer.getByRole("button", { name: "Regenerate" }).click();

  await expect(page.getByRole("region", { name: "Agent chat" }).getByText(/Regenerate variant .* warmer light, bigger case/)).toBeVisible();
  await expect(variants).toHaveCount(2, { timeout: 60_000 });
  await expect(variants.nth(1)).toContainText("v2");
  // The agent relays the feedback "in the user's words"; match it loosely.
  await expect(variants.nth(1)).toContainText(/warmer/i);
  await expect(variants.nth(1)).toContainText("draft", { timeout: 150_000 });
  await expect(variants.first()).toHaveText(v1Text);

  const { data } = await localDb().from("ad_variants").select("id, version, parent_variant_id, feedback").ilike("feedback", "%warmer%");
  expect(data).toHaveLength(1);
  const v2 = data![0];
  const { data: parent } = await localDb().from("ad_variants").select("version").eq("id", v2.parent_variant_id).single();
  expect([v2.version, parent?.version]).toEqual([2, 1]);
});

// Last, because it leaves a campaign card waiting in the chat.
test("New campaign asks the agent for another campaign card", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /loopy/i }).first().click();
  await page.getByRole("region", { name: "Board" }).getByRole("button", { name: "New campaign" }).click();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText("Set up a new campaign")).toBeVisible();
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});
