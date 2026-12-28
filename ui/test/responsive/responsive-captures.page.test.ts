import type { Page } from "playwright-core";

import { captureName } from "../../../src/ticket-mode/ui-server/capture.ts";
import { overflowProblem } from "../screenshots.ts";
import { launchBrowser, startSite } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import { compareWithBaseline } from "./baselines.ts";
import { fitOf, FRAMES, hitProblems } from "./layout.ts";
import type { FramedScreen } from "./responsive-captures.page.types.ts";
import { openScreenOf, SCREENS } from "./screens.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

describe("every screen at 390x844, 820x1180 and 1180x820", () => {
  const cases = SCREENS.flatMap((screen) => FRAMES.map((size) => ({ ...screen, size, label: `${screen.name} at ${size.width}x${size.height}` })));

  it.each(cases)("$label fits the screen's width and matches its baseline", async (screen) => {
    const { page, context } = await openScreenOf(shared.browser, shared.site.origin, { screen, size: screen.size });
    try {
      await assertFitsAndMatchesBaseline(page, screen);
    } finally {
      await context.close();
    }
  });

  it.each(SCREENS)("$name takes every tap 20px above and below a control's centre on a phone", async (screen) => {
    const { page, context } = await openScreenOf(shared.browser, shared.site.origin, { screen });
    expect(await hitProblems(page, screen.taps)).toEqual([]);
    await context.close();
  });
});

async function assertFitsAndMatchesBaseline(page: Page, screen: FramedScreen): Promise<void> {
  expect(overflowProblem({ route: screen.name, width: screen.size.width, ...(await fitOf(page)) })).toBeNull();
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  compareWithBaseline(captureName(`/${screen.name}`, screen.size), png);
}
