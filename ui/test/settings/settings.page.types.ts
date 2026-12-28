import type { Page } from "playwright-core";

import type { ViewConnection } from "../../src/api/types.ts";
import type { SettingsStand } from "./settings-stand.types.ts";

/** The options of `standOn`: whether the instance leaves every call unanswered. */
export type StandOnOptions = { hold?: boolean };

/** What the page does after it has opened, to reach a board's state; and the instance it opens against. */
export type Board = Readonly<{
  name: string;
  /** What the screenshot is called: `settings-<file>-<W>x<H>.png`. */
  file: string;
  path: string;
  connection?: ViewConnection;
  hold?: boolean;
  state?: () => SettingsStand;
  drive?: (page: Page, state: SettingsStand) => Promise<void>;
}>;
