import type { Browser, BrowserContext, Locator, Page } from "playwright-core";
import type { Size } from "../../../src/ticket-mode/capture.ts";
import { serveResponsive, type Options } from "./responsive-stand.ts";

/** The canvas's frames: a phone, a tablet upright and a tablet on its side. */
export const PHONE: Size = { width: 390, height: 844 };
export const TABLET: Size = { width: 820, height: 1180 };
export const LANDSCAPE: Size = { width: 1180, height: 820 };
export const FRAMES: readonly Size[] = [PHONE, TABLET, LANDSCAPE];

/** How far above and below a control's centre a tap must still land on it: half the 44px hit area, less the pixel at its edge. */
export const REACH = 20;

/** The clock the pages are drawn at, so the ages and times a capture shows are the same on every run. */
export const FROZEN_AT = Date.UTC(2026, 10, 9, 9, 0, 0);

/**
 * Runs `make` as if it were `FROZEN_AT`, so a stand's times are counted from the time the page is drawn at.
 * @param make the function to run
 */
export const atFrozenTime = <T>(make: () => T): T => atTime(FROZEN_AT, make);

/**
 * Runs `make` as if it were `at`: `Date.now` answers `at` until `make` returns, so for an async `make` only the part before its first `await` is at `at`.
 * @param at the time, in milliseconds, that `Date.now` answers
 * @param make the function to run
 */
export function atTime<T>(at: number, make: () => T): T {
  const real = Date.now;
  try {
    Date.now = () => at;
    return make();
  } finally {
    Date.now = real;
  }
}

export type Opened = Readonly<{ page: Page; context: BrowserContext }>;
type OpenOptions = Options & Readonly<{ touch?: boolean; ready?: (page: Page) => Promise<unknown> }>;

/**
 * Opens `route` at `size` over the responsive stand, with the clock frozen, motion reduced and a touch screen at tablet and phone widths, once the page has drawn what it read. The Tickets list
 * opens on Backlog, as the boards draw it.
 * @param browser the browser the page is opened in
 * @param origin the address of the running site
 * @param route the page's path, such as `/tickets`
 * @param size the frame's width and height
 * @param settings the touch and ready settings, and the rest the stand is given
 * @param settings.touch whether the screen takes touch, on at tablet and phone widths by default
 * @param settings.ready what the page waits for before it is measured, by default its level-one heading
 */
export async function openAt(browser: Browser, origin: string, route: string, size: Size, { touch = size.width <= TABLET.width, ready, ...options }: OpenOptions = {}): Promise<Opened> {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-GB" });
  await context.addInitScript(() => localStorage.setItem("ticket-mode.open", '["Backlog"]'));
  await atFrozenTime(() => serveResponsive(context, route, options));
  const page = await context.newPage();
  await page.clock.setFixedTime(FROZEN_AT);
  await page.goto(`${origin}${route}`);
  await (ready?.(page) ?? page.getByRole("heading", { level: 1 }).waitFor());
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, context };
}

/**
 * The document's `scrollWidth` and the viewport's `clientWidth`.
 * @param page the page to measure
 */
export const fitOf = (page: Page) => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));

/**
 * A box the page draws, rounded to the pixel; fails when the element is not drawn.
 * @param locator the element to measure
 */
export async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`${String(locator)} is not drawn`);
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
}

/**
 * Whether any element `locator` matches is drawn: in the layout and not hidden. False, without waiting, when none is in the page.
 * @param locator the elements to look at
 */
export const drawn = (locator: Locator): Promise<boolean> => locator.evaluateAll((elements) => elements.some((element) => element.checkVisibility() && element.getBoundingClientRect().width > 0));

/** The controls a tap must reach: the tab bar's items, every button, select and input. */
export const CONTROLS = ".tabs a, button, select, input";

/**
 * Every control under `scope` that is drawn, hit-tested `REACH` px above and below its centre once it is scrolled to the middle of the screen: each point must land on the control, inside it, or on
 * its own label. @returns the controls that miss, each named with where its taps landed.
 * @param page the page to check
 * @param scope the selector of the part of the page to check, the whole body by default
 */
export function hitProblems(page: Page, scope = "body"): Promise<string[]> {
  return page.evaluate(({ scope: root, selector, reach }) => {
    const nameOf = (element: Element) => `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40)}"`;
    const reaches = (control: Element, hit: Element | null): boolean => {
      if (hit === null) return false;
      if (hit === control || control.contains(hit)) return true;
      const label = hit.closest("label");
      return label !== null && (label.control === control || label.contains(control));
    };
    const controls = [...document.querySelectorAll(`${root} :is(${selector})`)].filter((element) => element.checkVisibility() && element.getBoundingClientRect().width > 0 && (element as HTMLInputElement).type !== "hidden");
    const missesOf = (control: Element): string[] => {
      control.scrollIntoView({ block: "center", inline: "center" });
      const box = control.getBoundingClientRect();
      const [centerX, centerY] = [box.left + box.width / 2, box.top + box.height / 2];
      const [above, below] = [document.elementFromPoint(centerX, centerY - reach), document.elementFromPoint(centerX, centerY + reach)];
      if (reaches(control, above) && reaches(control, below)) return [];
      return [`${nameOf(control)} (${Math.round(box.height)}px): above ${above === null ? "nothing" : nameOf(above)}, below ${below === null ? "nothing" : nameOf(below)}`];
    };
    const problems = controls.flatMap((control) => missesOf(control));
    window.scrollTo(0, 0);
    return problems;
  }, { scope, selector: CONTROLS, reach: REACH });
}
