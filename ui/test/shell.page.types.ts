import type { BrowserContext, Page } from "playwright-core";

/** A hold on the build's scripts: they wait for `release` before they are passed on, and `held` counts the requests waiting. */
export type ScriptHold = Readonly<{ release: () => void; held: () => number }>;

/** A page opened with the requests it asked, and its context. */
export type PageAsked = Readonly<{ page: Page; asked: string[]; context: BrowserContext }>;

/** A page opened with its scripts held, and the hold that releases them. */
export type HeldPage = Readonly<{ page: Page; context: BrowserContext; hold: ScriptHold }>;

/** The heading and the document title a page is expected to show. */
export type Headline = Readonly<{ h1: string; title: string }>;
