import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { BrowserContext, Locator } from "playwright-core";

import { outcomesAnswer } from "../../../src/ticket-mode/outcomes/route.ts";
import { captureName } from "../../../src/ticket-mode/ui-server/capture.ts";
import { boardSizedStand } from "../fixtures.ts";
import { serveInstance } from "../instance-routes.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import { DAY, NOW, outcomesFiles, retroAnswerOf } from "./outcomes-stand.ts";
import type { OutcomesFiles, ScorecardAnswer, ScorecardAnswers } from "./outcomes-stand.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const CAPTURES = join(UI_ROOT, "captures", "outcomes");
const WEEK = `/outcomes?from=${NOW - 7 * DAY}&to=${NOW}`;

async function assertDrawsFigureRunsThenCapture(context: BrowserContext, screen: (typeof SCREENS)[number]): Promise<void> {
  await serveOutcomes(context, outcomesFiles());
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${WEEK}`);
  await page.getByRole("heading", { name: "By model and effort" }).waitFor();
  expect(await page.locator(".page-count").first().textContent()).toBe("3 runs");
  await page.getByRole("button", { name: /^opus\/high, Cost:/ }).click();
  await page.getByRole("heading", { name: "Cost, opus/high" }).waitFor();
  expect(await page.locator(".outcomes-run").allTextContents()).toEqual(["A11-1", "A11-2"]);
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(overflowProblem({ route: WEEK, width: screen.width, scrollWidth, clientWidth })).toBeNull();
  mkdirSync(CAPTURES, { recursive: true });
  writeFileSync(join(CAPTURES, captureName("outcomes", screen)), await page.screenshot({ fullPage: true }));
}

/** The Outcomes page, opened in `context` on its default week over an instance whose `/api/retro` answers what `retro` gives at each read, and what the page asked that route for. */
async function scorecardOn(context: BrowserContext, retro: ScorecardAnswers) {
  await serveOutcomes(context, outcomesFiles());
  const asked: string[] = [];
  await context.route(/\/api\/retro(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    const state = retro();
    const [status, body] = state === "failed" ? [500, { error: "the retro could not be worked out" }] : [200, retroAnswerOf(state, url.searchParams)];
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}/outcomes`);
  return { page, asked, section: page.getByRole("region", { name: "Scorecard" }) };
}

const cellsOf = (section: Locator, measure: string): Promise<string[]> => section.getByRole("row").filter({ has: section.page().getByRole("rowheader", { name: measure, exact: true }) }).locator("th, td").allTextContents();

describe("the Scorecard section (HEY-636)", () => {
  it("draws each measure with its value, n of m, change and notes, above the tables", async () => {
    await using context = await shared.browser.newContext({ viewport: SCREENS[0] });
    const { page, asked, section } = await scorecardOn(context, () => "full");
    await section.getByRole("table").waitFor();
    expect(asked).toEqual([""]);
    expect(await section.getByRole("row").count()).toBe(14);
    expect(await cellsOf(section, "successful tickets per day")).toEqual(["successful tickets per day", "0.57", "4 in 7 days", "+0.57 (before: 0)", ""]);
    expect(await cellsOf(section, "first-pass approval")).toEqual(["first-pass approval", "67%", "2 of 3", "before: unknown", "1 left out: no review on record"]);
    const minutesCells = await cellsOf(section, "active human minutes per successful ticket");
    expect(minutesCells.slice(0, 3)).toEqual(["active human minutes per successful ticket", "0 min estimate", "0 min over 4"]);
    expect(minutesCells[4]).toContain("from acts on the board");
    const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
    expect(headings.slice(0, 2)).toEqual(["Scorecard", "By model and effort"]);
    mkdirSync(CAPTURES, { recursive: true });
    writeFileSync(join(CAPTURES, captureName("scorecard", SCREENS[0])), await page.screenshot({ fullPage: true }));
  });

  it("filters the section, and only the section, by the repository picked", async () => {
    await using context = await shared.browser.newContext({ viewport: SCREENS[0] });
    const { page, section } = await scorecardOn(context, () => "full");
    await section.getByRole("table").waitFor();
    const picker = section.getByRole("combobox", { name: "Repository" });
    expect(await picker.locator("option").allTextContents()).toEqual(["All repositories", "a11ign/agent-org", "a11ign/site"]);
    await picker.selectOption("a11ign/site");
    const siteCells = await cellsOf(section, "successful tickets per day");
    expect(siteCells.slice(1, 3)).toEqual(["0.14", "1 in 7 days"]);
    expect(await page.locator(".page-count").first().textContent()).toBe("3 runs");
  });

  it("shows what cannot be known as unknown with its reason, never as 0", async () => {
    await using context = await shared.browser.newContext({ viewport: SCREENS[0] });
    const { section } = await scorecardOn(context, () => "unknown");
    await section.getByRole("table").waitFor();
    expect(await cellsOf(section, "successful tickets per day")).toEqual(["successful tickets per day", "unknown", "unknown", "no figure for the period before", "the record of runs was not read"]);
    expect(await section.getByText("No finished tickets in this period").count()).toBe(0);
  });

  it("says no ticket finished in an empty period, with the measures still listed", async () => {
    await using context = await shared.browser.newContext({ viewport: SCREENS[0] });
    const { section } = await scorecardOn(context, () => "empty");
    await section.getByText("No finished tickets in this period").waitFor();
    expect(await section.getByRole("row").count()).toBe(14);
    const costCells = await cellsOf(section, "cost per successful ticket");
    expect(costCells.slice(1)).toEqual(["unknown", "$0 over 0 successful", "no figure for the period before", "no successful ticket in the period"]);
  });

  it("says a failed read in the section, leaves the tables drawn, and reads again on Try again", async () => {
    await using context = await shared.browser.newContext({ viewport: SCREENS[0] });
    let state: ScorecardAnswer = "failed";
    const { page, section } = await scorecardOn(context, () => state);
    await section.getByRole("alert").waitFor();
    expect(await section.getByRole("alert").textContent()).toContain("The scorecard could not be read. the retro could not be worked out");
    await page.getByRole("heading", { name: "By model and effort" }).waitFor();
    state = "full";
    await section.getByRole("button", { name: "Try again" }).click();
    await section.getByRole("table").waitFor();
    await section.getByRole("table").waitFor();
    expect(await section.getByRole("alert").count()).toBe(0);
  });
});

/**
 * Answers `/api/outcomes` with the real route over `files`; every other instance call as the board-sized stand-in does. Routes added later are matched first.
 * @param context the browser context the routes are added to
 * @param files the scratch log the route reads, by its state directory and host path
 */
async function serveOutcomes(context: BrowserContext, files: OutcomesFiles): Promise<void> {
  await serveInstance(context, { stand: boardSizedStand() });
  await context.route(/\/api\/outcomes(\?|$)/, (route) => {
    const [status, body] = outcomesAnswer({ stateDir: files.stateDir, hostPath: files.hostPath, now: NOW }, new URL(route.request().url()).searchParams);
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

describe("the Outcomes page at 1440px and at 390px", () => {
  it.each(SCREENS)("draws the week's tables and the runs behind a figure, with no horizontal overflow, at $width px", async (screen) => {
    await using context = await shared.browser.newContext({ viewport: screen, deviceScaleFactor: 1 });
    await assertDrawsFigureRunsThenCapture(context, screen);
  });
});
