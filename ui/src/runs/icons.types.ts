import type { RunAction } from "../api/types.ts";
import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";

/** The props of a status icon: the status it draws. */
export type StatusIconProps = Readonly<{ status: RunStatus }>;

/** The props of a spinner: the colour track it is drawn in. */
export type SpinnerProps = Readonly<{ track: string }>;

/** The props of an action icon: the verb of the button it is drawn in. */
export type ActionIconProps = Readonly<{ verb: RunAction }>;
