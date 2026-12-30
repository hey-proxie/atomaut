// @ts-check
import type { ReportedUpdate } from "../page-reports/page-reports.types.ts";

/** What the command answers: the version this host runs (null when unreadable), the last update with the pages that reported it (null when none did), and every update the file holds, the newest last. */
export type PageReportsAnswer = Readonly<{ running: string | null; last: ReportedUpdate | null; updates: readonly ReportedUpdate[] }>;

/** The command's exit code, and what it prints: on stderr when it could not answer (`refused`), else on stdout. */
export type PageReportsResult = Readonly<{ code: number; out: string; refused?: true }>;

/** Prints an answer as text, or as JSON. */
export type AnswerRenderer = (answer: PageReportsAnswer) => string;

/** The part of the package manifest the test reads: the version this checkout is.
 */
export type PackageManifest = { version: string };
