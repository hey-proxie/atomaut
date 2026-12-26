import type { Checked } from "../../plugins/health-read.types.ts";
import type { PluginCheck } from "../../plugins/manifest.types.ts";
import type { MessagingState } from "../../plugins/view.types.ts";

/** Starts the checks again. */
export type Rerun = () => void;

/** Says a line on the board's log. */
export type SayLine = (line: string) => void;

/** What the rule of a late check is applied with: the check's time limit, the wait before it runs again, and the board's log. */
export type LateRules = Readonly<{ limitMs: number; rerunMs: number; log: SayLine }>;

/** A run's checks as they are kept: the checks without a first miss's row or failure, the names not read yet, and the rows whose changes are said on the log. */
export type LateHeld = Readonly<{ checked: Checked; unread: readonly string[]; said: Readonly<Record<string, readonly PluginCheck[]>> }>;

/** Which plugin's secret was stored, what the project says of messaging, and the check's time limit. */
export type SecretRead = Readonly<{ plugin: string; messaging: MessagingState; limitMs: number }>;
