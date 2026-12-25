import type { BrowserContext, Page } from "playwright-core";

/** The page's way to the instance: `stop` takes its service down, `startOn` brings it back on another version, and `update` and `down` say what it is now. */
export type UpdateLink = {
  stop: () => void;
  startOn: (next: object) => void;
  update: () => object;
  down: () => boolean;
};

/** A page of the updating screens, the context it is open in, and the way to its instance. */
export type Opened = Readonly<{ page: Page; context: BrowserContext; link: UpdateLink }>;

/** One of the four Updating screens: how it is reached, and the heading it shows. */
export type Stage = Readonly<{ name: string; update: object; drive: (opened: Opened) => Promise<void>; heading: string }>;

/** A Run detail or Runs page that is drawn while the instance drains, and what it waits for. */
export type Drained = Readonly<{ name: string; path: string; ready: (page: Page) => Promise<void> }>;
