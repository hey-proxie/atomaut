import type { ChildProcess } from "node:child_process";

import type { Browser, Page } from "playwright-core";

import type { PageReport } from "../src/ticket-mode/page-reports/page-reports.types.ts";
import type { Layout } from "./board-update-check-run.ts";

/** The options of a spawn whose folder is the release's: its `cwd`. */
export type CwdOptions = { cwd: string };

/** What the board's queue answers: the entries it holds and the update it is on. */
export type QueueAnswer = { entries: { ticket: { key: string }; phase: string; toolVersion?: string }[]; update: { version: string | null; note: unknown; next: string | null } };

/** The headless Chromium, the board page's process and the worker's process one check runs with. */
export type Running = Readonly<{ layout: Layout; browser: Browser; pane: ChildProcess }>;

/** Cuts a release of the throwaway remote: its version, and the summary its changelog line starts with (`Breaking: ` marks a breaking release). */
export type Release = (version: string, summary?: "Breaking: ") => void;

/** The inputs of one release cut: the remote's folder, its git, the version and the changelog summary. */
export type ReleaseCut = { remote: string; git: (arguments_: string[]) => string; version: string; summary: string };

/** What the breaking update reads: the run's layout, the Runs page, the worker's process and the release it cuts. */
export type BreakingUpdateInput = { layout: Layout; page: Page; pane: ChildProcess; release: Release };

/** A restart hook: it is told the name of the version it restarts on. */
export type RestartHook = (name: string) => void;

/** What `ticket:page-reports --json` answers: the version running, and the last update's pages. */
export type PageReportsAnswer = { running: string | null; last: { pages: PageReport[] } | null };

/** A check of one value: whether the value holds. */
export type Holds<T> = (value: T) => boolean;
