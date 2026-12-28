import type { Page } from "playwright-core";

import type { ViewConnection } from "../../src/api/types.ts";
import type { SettingsStand } from "../settings/settings-stand.types.ts";
import type { pluginsSettings } from "./plugins-stand.ts";
import type { PluginsStand } from "./plugins-stand.types.ts";

export type Board = Readonly<{
  name: string;
  /** What the screenshot is called: `plugins-<file>-<W>x<H>.png`. */
  file: string;
  connection?: ViewConnection;
  plugins?: () => PluginsStand;
  drive?: (page: Page, plugins: PluginsStand, settings: SettingsStand) => Promise<void>;
}>;

export type Stands = Readonly<{ plugins: PluginsStand; settings: ReturnType<typeof pluginsSettings> }>;

/** The control a confirmation is asked from, and the heading it says. */
export type ControlHeading = Readonly<{ control: ReturnType<Page["getByRole"]>; heading: string }>;

/** A check that is drawn on a page: it is given the page and waits for what it draws. */
export type DrawnCheck = (page: Page) => ReturnType<ReturnType<Page["getByRole"]>["waitFor"]>;
