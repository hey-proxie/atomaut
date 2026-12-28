import type { Page } from "playwright-core";

import { launchBrowser } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import type { OpenPage, WaitOptions } from "./page-wait.page.types.ts";

const shared = {} as Pick<SharedSite, "browser">;
beforeAll(async () => { shared.browser = await launchBrowser(); });
afterAll(async () => { await shared.browser.close(); });

/** What the wait for an element that never comes fails with, in the page `open` gives, with the wait's `options`. */
async function failureOf(open: OpenPage, options?: WaitOptions): Promise<string> {
  const page = await open();
  const failure = await failureOfWait(page, options);
  await page.context().close();
  return failure;
}

/**
 * What a wait for `#never` on `page` answers: "it came" when it comes, else the message of its failure.
 * @param page the page the wait is made in
 * @param options the wait's options, as the wait is given them
 */
async function failureOfWait(page: Page, options?: WaitOptions): Promise<string> {
  try {
    await page.waitForSelector("#never", options);
    return "it came";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("a page wait that never ends", () => {
  it("fails before its test does, naming what it waited for, however the page was opened", async () => {
    const failures = await Promise.all([failureOf(() => shared.browser.newPage()), failureOf(async () => { const context = await shared.browser.newContext(); return context.newPage(); })]);
    for (const failure of failures) {
      expect(failure).toContain("20000ms exceeded");
      expect(failure).toContain("#never");
    }
  });

  it("keeps the timeout a test gives", async () => {
    expect(await failureOf(() => shared.browser.newPage(), { timeout: 200 })).toContain("200ms exceeded");
  });
});
