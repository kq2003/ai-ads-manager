// End-to-end: the review drawer (Product & UX Design, steps 6–8; test cases 24 and 33).
// Runs after 02-campaign.spec.ts, which generated Loopy's "Holiday gifting" ads.
import { expect, test, type Page } from "@playwright/test";
import { localDb, openStore } from "./helpers";

test.describe.configure({ mode: "serial" });


async function openFirstAd(page: Page) {
  await openStore(page, "https://loopycases.com");
  const board = page.getByRole("region", { name: "Board" });
  const tile = board.locator('[data-status="draft"], [data-status="approved"]').first();
  await expect(tile).toBeVisible();
  const label = await tile.getAttribute("aria-label");
  await tile.getByRole("button").click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Ad preview")).toBeVisible();
  return { drawer, label };
}

test("tiles are named Ad 1–4 and show Review on hover (40, part)", async ({ page }) => {
  await openStore(page, "https://loopycases.com");
  const ads = page.getByRole("list", { name: "Ads" }).getByRole("listitem");
  await expect(ads.first()).toHaveAccessibleName(/^Ad 1: /);
  await expect(ads.nth(3)).toHaveAccessibleName(/^Ad 4: /);
  const tile = page.locator('[data-status="draft"], [data-status="approved"]').first();
  // The overlay is always in the page and fades in on hover, so check its opacity.
  const review = tile.getByText("Review", { exact: true });
  await expect(review).toHaveCSS("opacity", "0");
  await tile.getByRole("button").hover();
  await expect(review).toHaveCSS("opacity", "1");
});

test("the board panel hides, shows, and keeps the width it was dragged to (40, part)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStore(page, "https://loopycases.com");
  const panel = page.getByTestId("board-panel");
  await expect(panel).toBeVisible();
  await page.getByRole("button", { name: "Hide board" }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Show board" }).click();
  await expect(panel).toBeVisible();

  const before = (await panel.boundingBox())!.width;
  const handle = (await page.getByRole("separator", { name: "Resize board" }).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 150, handle.y + handle.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = (await panel.boundingBox())!.width;
  expect(after).toBeGreaterThan(before + 100);
  await page.reload();
  await expect(panel).toBeVisible();
  expect(Math.abs((await panel.boundingBox())!.width - after)).toBeLessThan(4);
});

test("a failed tile's Retry makes the ad again without a chat message (41)", async ({ page }) => {
  await openStore(page, "https://loopycases.com");
  const board = page.getByRole("region", { name: "Board" });
  const last = board.getByRole("list", { name: "Ads" }).getByRole("listitem").last();
  await expect(last).toHaveAttribute("data-status", "draft");
  // Mark the last ad's newest variant failed, as if its image had timed out.
  const name = (await last.getAttribute("aria-label"))!;
  const headline = name.replace(/^Ad \d+: /, "");
  const db = localDb();
  const { data: rows } = await db.from("ad_variants").select("id").eq("headline", headline).order("version", { ascending: false }).limit(1);
  await db.from("ad_variants").update({ status: "failed", error: "Image generation failed: timeout" }).eq("id", rows![0].id);
  await page.reload();
  const chatMessages = page.getByRole("region", { name: "Agent chat" }).locator("[class*=is-user]");
  const before = await chatMessages.count();
  const tile = board.getByRole("list", { name: "Ads" }).getByRole("listitem").last();
  await expect(tile).toHaveAttribute("data-status", "failed");
  await tile.getByRole("button", { name: /^Retry ad \d+$/ }).click();
  await expect(tile).toHaveAttribute("data-status", "draft", { timeout: 120_000 });
  expect(await chatMessages.count()).toBe(before);
});

test("the ad detail is a movable window: everything reachable at 1280×800, remembered, ‹ › and Esc (40)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { drawer: detail } = await openFirstAd(page);
  await expect(detail).toHaveAccessibleName(/^Ad \d+ of \d+/);
  // The whole detail is reachable by scrolling inside the window; the page never scrolls sideways.
  const regenerate = detail.getByRole("button", { name: /Regenerate|Generating/ });
  await regenerate.scrollIntoViewIfNeeded();
  await expect(regenerate).toBeInViewport();
  await expect(detail.getByLabel("Headline")).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Drag the title bar; the window moves and opens there again after a reload.
  const bar = (await detail.getByTestId("ad-window-title-bar").boundingBox())!;
  await page.mouse.move(bar.x + 40, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x - 160, bar.y + 60, { steps: 5 });
  await page.mouse.up();
  const moved = (await detail.boundingBox())!;
  expect(moved.x).toBeLessThan(bar.x - 100);
  await page.reload();
  const { drawer: again } = await openFirstAd(page);
  expect(Math.abs((await again.boundingBox())!.x - moved.x)).toBeLessThan(4);

  // The chat stays usable while it's open (not modal).
  await expect(page.getByRole("region", { name: "Agent chat" }).getByRole("textbox")).toBeEditable();

  const before = await again.getAttribute("aria-labelledby");
  const next = again.getByRole("button", { name: "Next ad" });
  await ((await next.isEnabled()) ? next : again.getByRole("button", { name: "Previous ad" })).click();
  await expect(again).not.toHaveAttribute("aria-labelledby", before!);
  await page.keyboard.press("Escape");
  await expect(again).toBeHidden();
});

test("on a phone the board starts hidden and opens over the whole chat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStore(page, "https://loopycases.com");
  const panel = page.getByTestId("board-panel");
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Show board" }).click();
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox())!.width).toBeGreaterThan(380);
});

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
  await openStore(page, "https://loopycases.com");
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

/** Each ad of Loopy's newest campaign, by position, with its versions oldest first. */
async function adsInDb() {
  const db = localDb();
  const { data: brand } = await db.from("brands").select("id").eq("store_url", "https://loopycases.com").single();
  const { data: campaign } = await db.from("campaigns").select("id").eq("brand_id", brand!.id).order("created_at", { ascending: false }).limit(1).single();
  const { data: ads } = await db.from("ads").select("id, position, ad_variants(id, version, status, headline, feedback)").eq("campaign_id", campaign!.id).order("position");
  return ads!.map((ad) => ({ position: ad.position, variants: [...ad.ad_variants].sort((x, y) => x.version - y.version) }));
}

/** Sends a chat message and waits for the agent's reply to finish (the box is disabled while it works). */
async function tellAgent(page: Page, text: string) {
  const box = page.getByRole("region", { name: "Agent chat" }).getByPlaceholder("Tell the agent what to change…");
  await expect(box).toBeEnabled();
  await box.fill(text);
  await box.press("Enter");
  await expect(box).toBeDisabled();
  await expect(box).toBeEnabled({ timeout: 240_000 });
}

test("from the chat, by position: edit ad 2's headline, approve ad 1, regenerate all four (42)", async ({ page }) => {
  test.setTimeout(360_000);
  await openStore(page, "https://loopycases.com");
  const before = await adsInDb();

  // A text change redraws ad 2 over the same image: no new version.
  await tellAgent(page, 'Change ad 2\'s headline to "Made for gifting"');
  const afterEdit = await adsInDb();
  const ad2 = afterEdit.find((a) => a.position === 2)!;
  expect(ad2.variants).toHaveLength(before.find((a) => a.position === 2)!.variants.length);
  expect(ad2.variants.at(-1)!.headline).toBe("Made for gifting");
  await expect(page.getByRole("list", { name: "Ads" }).getByRole("listitem", { name: "Ad 2: Made for gifting" })).toBeVisible();

  // Ad 1's newest version is approved, and stays approved after a reload.
  await tellAgent(page, "Approve ad 1");
  await page.reload();
  await expect(page.getByRole("list", { name: "Ads" }).getByRole("listitem").first()).toHaveAttribute("data-status", "approved");
  expect((await adsInDb())[0].variants.at(-1)!.status).toBe("approved");

  // "All four" makes exactly one new version per ad, each with the feedback.
  await tellAgent(page, "Regenerate all four, darker");
  const after = await adsInDb();
  expect(after.map((a) => a.variants.length)).toEqual(afterEdit.map((a) => a.variants.length + 1));
  for (const ad of after) expect(ad.variants.at(-1)!.feedback ?? "").toMatch(/dark/i);
});

// Last, because it leaves a campaign card waiting in the chat.
test("New campaign asks the agent for another campaign card", async ({ page }) => {
  await openStore(page, "https://loopycases.com");
  await page.getByRole("region", { name: "Board" }).getByRole("button", { name: "New campaign" }).click();
  await expect(page.getByRole("region", { name: "Agent chat" }).getByText("Set up a new campaign")).toBeVisible();
  await expect(page.getByRole("region", { name: "Campaign card" })).toBeVisible();
});
