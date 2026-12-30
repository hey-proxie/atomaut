/**
 * The types of `breaking-update.ts`.
 */

import type { ChildProcess } from "node:child_process";

import type { Page } from "playwright-core";

import type { Layout } from "../board-update-check-run.ts";
import type { Release } from "./remote.types.ts";

/** What the breaking update reads: the run's layout, the Runs page, the worker's process and the release it cuts. */
export type BreakingUpdateInput = { layout: Layout; page: Page; pane: ChildProcess; release: Release };
