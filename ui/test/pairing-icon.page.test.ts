/**
 * The pairing page in Chromium, as a browser that has not paired gets it (HEY-657): its policy lets the mark load, and the mark's file answers with no cookie.
 */
import { join } from "node:path";

import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { ui, WORK } from "../../src/ticket-mode/ui-server/ui-server-fixture.ts";
import { launchBrowser } from "./site.ts";

it("loads the mark on the pairing page with no cookie", async () => {
  await using served = await ui([WORK], { uiBuilds: [join(temporaryDirectory("ui-pairing-icon-"), "ui-build")] });
  await using browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(served.base, { waitUntil: "load" });
  expect(await page.title()).toBe("Pair this browser");
  expect(await page.locator("img.mark").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});
