import type { Page } from "playwright-core";

/** One element that took the focus: what it is called, and whether it showed a focus ring (an outline or a shadow) while it had it. */
export type Stop = Readonly<{ name: string; ringed: boolean }>;

/** The most Tabs a walk presses: far above any page's controls, so a walk that never ends fails instead of hanging. */
const MAX_TABS = 800;

/**
 * Presses Tab from the top until the focus comes round, and returns each stop in order. Every element it stops on is marked, for `unreached`. `within` is where the walk starts and ends: a dialog,
 * which takes the focus when it opens, is walked from itself and not from the page behind it.
 * @param page the page the walk presses Tab on
 * @param within the selector the walk starts and ends in, or `body` for the whole page
 */
export async function tabThrough(page: Page, within = "body"): Promise<Stop[]> {
  await page.evaluate(() => document.querySelectorAll<HTMLElement>("[data-kb-seen]").forEach((element) => element.removeAttribute("data-kb-seen")));
  await fromTop(page, within);
  return tabUntilRound(page, within, []);
}

async function tabUntilRound(page: Page, within: string, stops: Stop[]): Promise<Stop[]> {
  if (stops.length === MAX_TABS) throw new Error(`the focus never came round in ${MAX_TABS} Tabs: ${stops.slice(-3).map(({ name }) => name).join(" | ")}`);
  const stop = await pressTab(page, within);
  if (stop === "left" || stop === "round") return stops;
  return tabUntilRound(page, within, [...stops, stop]);
}

/** Presses Tab once on `page` and reads where the focus went: the stop it made, `"left"` for no element, or `"round"` for an element already stopped on or the start of `within`. */
async function pressTab(page: Page, within: string): Promise<Stop | "left" | "round"> {
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(readFocused, within);
  return typeof focused === "string" ? focused : { name: nameOf(focused), ringed: ringed(focused) };
}

/** What the page says of the element that took the focus: what it could be called, what it is, and how its focus ring is drawn. */
type Focused = Readonly<{
  words: string; tag: string; type: string | undefined; id: string; className: string;
  focusVisible: boolean; outlineStyle: string; outlineWidth: string; boxShadow: string;
}>;

/**
 * Reads where the focus went after one Tab: the element it stopped on, `"left"` for no element, or `"round"` for an element already stopped on or the start of `within`.
 * It runs in the page, so it reads only the page's own globals and calls nothing outside itself.
 * @param scope where the walk starts and ends: a selector, or `"body"` for the whole page
 * @returns the element, `"left"`, or `"round"`
 */
function readFocused(scope: string): Focused | "left" | "round" {
  const element = document.activeElement as (HTMLElement & Partial<HTMLInputElement>) | null;
  if (element === null || element === document.body || element === document.documentElement) return "left" as const;
  const isStart = scope !== "body" && element === document.querySelector(scope);
  if (isStart || element.dataset.kbSeen !== undefined) return "round" as const;
  element.dataset.kbSeen = "1";
  const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element);
  return {
    words: element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? element.textContent ?? element.getAttribute("title") ?? element.tagName,
    tag: element.tagName, type: element.type, id: element.id, className: String(element.className), focusVisible: element.matches(":focus-visible"), outlineStyle, outlineWidth, boxShadow,
  };
}

/**
 * An element with no words is named by what it is, so a failure says which.
 * @param focused the element that took the focus
 * @param focused.words what it is labelled or says
 * @param focused.tag its tag name
 * @param focused.type its `type`, when it has one
 * @param focused.id its id, or empty
 * @param focused.className its classes, or empty
 */
function nameOf({ words, tag, type, id, className }: Focused): string {
  const said = words.trim().replace(/\s+/g, " ").slice(0, 60);
  return said !== "" ? said : `<${tag.toLowerCase()}${type ? ` type=${type}` : ""}${id ? ` id=${id}` : ""}${className ? ` class=${className}` : ""}>`;
}

/**
 * Whether the element showed a focus ring: an outline or a shadow, while focus was visible.
 * @param focused the element that took the focus
 * @param focused.focusVisible whether it matched `:focus-visible`
 * @param focused.outlineStyle its outline's style
 * @param focused.outlineWidth its outline's width
 * @param focused.boxShadow its shadow
 */
function ringed({ focusVisible, outlineStyle, outlineWidth, boxShadow }: Focused): boolean {
  const outlined = outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0;
  return focusVisible && (outlined || boxShadow !== "none");
}

/**
 * Puts the focus before the first element, as a page just opened has it. A browser tabs on from the last place a person pressed or focused, even once that element is blurred, and focusing the page
 * itself is what sends the next Tab to the first element.
 * @param page the page whose focus is placed
 * @param within the selector the walk starts in, or `body` for the whole page
 */
export async function fromTop(page: Page, within = "body"): Promise<void> {
  await page.evaluate((scope) => {
    (document.activeElement as HTMLElement | null)?.blur();
    const start = (document.querySelector(scope) ?? document.body) as HTMLElement;
    const had = start.getAttribute("tabindex");
    start.setAttribute("tabindex", "-1");
    start.focus();
    if (had === null) start.removeAttribute("tabindex");
    window.scrollTo(0, 0);
  }, within);
}

const unreachedIn = (within: string): string[] => {
  const controls = [...(document.querySelector(within) ?? document.body).querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex]")];
  const shown = (element: HTMLElement): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden" && element.closest("[inert], [hidden], [aria-hidden='true']") === null;
  const radios = controls.filter((element): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === "radio");
  const groupOf = (radio: HTMLInputElement): HTMLInputElement[] => radios.filter((other) => other.name === radio.name && other.form === radio.form);
  const stopOfGroup = (radio: HTMLInputElement): boolean => radio === (groupOf(radio).find((other) => other.checked) ?? groupOf(radio)[0]);
  return controls
    .filter((element) => !(element instanceof HTMLInputElement && element.type === "hidden") && !(element as HTMLButtonElement).disabled && element.tabIndex >= 0 && shown(element))
    .filter((element) => !(element instanceof HTMLInputElement && element.type === "radio") || stopOfGroup(element as HTMLInputElement))
    .filter((element) => element.dataset.kbSeen === undefined)
    .map((element) => (element.getAttribute("aria-label") ?? element.textContent ?? element.tagName).trim().replace(/\s+/g, " ").slice(0, 60));
};

/**
 * The controls inside `scope` (a selector; the whole page by default) that the walk never stopped on, by name.
 * A radio group is one stop, as a browser tabs it.
 * @param page the page whose controls are read
 * @param scope the selector the controls are looked for in, or `body` for the whole page
 */
export async function unreached(page: Page, scope = "body"): Promise<string[]> {
  return page.evaluate(unreachedIn, scope);
}

/**
 * Whether the focus is inside the first element `selector` matches.
 * @param page the page whose focus is read
 * @param selector the selector of the element that may hold the focus
 */
export const focusIsIn = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate((within) => document.querySelector(within)?.contains(document.activeElement) ?? false, selector);
