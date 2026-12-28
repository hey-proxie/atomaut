import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { BrowserContext } from "playwright-core";

import { lessonsRoute } from "../../../src/ticket-mode/retro/lessons-route.ts";
import { captureName } from "../../../src/ticket-mode/ui-server/capture.ts";
import { boardSizedStand } from "../fixtures.ts";
import { serveInstance } from "../instance-routes.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import { CHANGESET, lessonsState } from "./lessons-stand.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const CAPTURES = join(UI_ROOT, "captures", "lessons");

async function assertSavesLessonThenCapture(context: BrowserContext, screen: (typeof SCREENS)[number]): Promise<void> {
  await serveLessons(context, lessonsState());
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}/lessons`);
  await page.getByRole("heading", { name: "agent-org" }).waitFor();
  expect(await page.locator(".page-count").first().textContent()).toBe("2 lessons");
  const lesson = page.locator(".lesson", { hasText: CHANGESET });
  await lesson.getByRole("button", { name: "Edit" }).click();
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(overflowProblem({ route: "/lessons", width: screen.width, scrollWidth, clientWidth })).toBeNull();
  mkdirSync(CAPTURES, { recursive: true });
  writeFileSync(join(CAPTURES, captureName("lessons-editing", screen)), await page.screenshot({ fullPage: true }));
  await page.getByRole("textbox", { name: "Lesson text, agent-org" }).fill("Add a changeset for every change to a published package.");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("Add a changeset for every change to a published package.").waitFor();
  writeFileSync(join(CAPTURES, captureName("lessons", screen)), await page.screenshot({ fullPage: true }));
}

/**
 * Answers `/api/lessons` and its edits with the real route over `stateDirectory`; every other instance call as the board-sized stand-in does. Routes added later are matched first.
 * @param context the browser context whose requests are answered
 * @param stateDirectory the scratch state folder the routes read and write
 */
async function serveLessons(context: BrowserContext, stateDirectory: string): Promise<void> {
  await serveInstance(context, { stand: boardSizedStand() });
  await context.route(/\/api\/lessons(\/[a-z]+)?$/, (route) => {
    const request = route.request();
    const path = /(\/api\/lessons(?:\/[a-z]+)?)$/.exec(request.url())?.[1] ?? "";
    const [status, body] = lessonsRoute({ stateDir: stateDirectory, on: true }, { method: request.method(), path, body: request.postDataJSON() ?? {} }) ?? [404, { error: "no route" }];
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

describe("the Lessons page at 1440px and at 390px", () => {
  it.each(SCREENS)("lists each repository's lessons and saves an edit, with no horizontal overflow, at $width px", async (screen) => {
    await using context = await shared.browser.newContext({ viewport: screen, deviceScaleFactor: 1 });
    await assertSavesLessonThenCapture(context, screen);
  });
});
