import type { ChildProcess } from "node:child_process";

import type { Browser } from "playwright-core";

import type { Layout } from "./board-update-check-run.ts";

/** The headless Chromium, the board page's process and the worker's process one check runs with. */
export type Running = Readonly<{ layout: Layout; browser: Browser; pane: ChildProcess }>;
