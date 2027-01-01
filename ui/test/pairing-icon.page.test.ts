/**
 * The mark in Chromium (HEY-657): on the pairing page, as a browser that has not paired gets it, its policy lets the mark load and the mark's file answers with no cookie; in the
 * built header, its shapes are painted.
 */
import { join } from "node:path";

import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { ui, WORK } from "../../src/ticket-mode/ui-server/ui-server-fixture.ts";
import { launchBrowser, startSite } from "./site.ts";

it("loads the mark on the pairing page with no cookie", async () => {
  await using served = await ui([WORK], { uiBuilds: [join(temporaryDirectory("ui-pairing-icon-"), "ui-build")] });
  await using browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(served.base, { waitUntil: "load" });
  expect(await page.title()).toBe("Pair this browser");
  expect(await page.locator("img.mark").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

it("paints the header's mark: a tile in the accent with a white letter and dot", async () => {
  const site = await startSite();
  try {
    await using browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(`${site.origin}/tickets`, { waitUntil: "load" });
    // One read of all three, so that no redraw of the island comes between them.
    const paint = await page.evaluate(() => [[".mark-tile", "fill"], [".mark-letter", "stroke"], [".mark-dot", "fill"]].map(([selector, property]) => getComputedStyle(document.querySelector(selector) as Element).getPropertyValue(property)));
    expect(paint).toEqual(["rgb(91, 99, 217)", "rgb(255, 255, 255)", "rgb(255, 255, 255)"]);
  } finally {
    await site.stop();
  }
});
