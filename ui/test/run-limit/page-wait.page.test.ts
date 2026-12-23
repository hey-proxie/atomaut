import type { Browser, Page } from "playwright-core";
import { launchBrowser } from "../site.ts";

let browser: Browser;
beforeAll(async () => { browser = await launchBrowser(); });
afterAll(async () => { await browser.close(); });

/** What the wait for an element that never comes fails with, in the page `open` gives, with the wait's `options`. */
async function failureOf(open: () => Promise<Page>, options?: { timeout: number }): Promise<string> {
  const page = await open();
  const failure = await page.waitForSelector("#never", options).then(() => "it came", (cause: Error) => cause.message);
  await page.context().close();
  return failure;
}

describe("a page wait that never ends", () => {
  it("fails before its test does, naming what it waited for, however the page was opened", async () => {
    const failures = await Promise.all([failureOf(() => browser.newPage()), failureOf(async () => (await browser.newContext()).newPage())]);
    for (const failure of failures) {
      expect(failure).toContain("20000ms exceeded");
      expect(failure).toContain("#never");
    }
  });

  it("keeps the timeout a test gives", async () => {
    expect(await failureOf(() => browser.newPage(), { timeout: 200 })).toContain("200ms exceeded");
  });
});
