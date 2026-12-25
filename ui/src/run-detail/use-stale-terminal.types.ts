import type { MouseEvent as ReactMouseEvent } from "react";
import { type ActionInputs } from "../runs/use-run-actions.ts";
import type { RunEntry } from "../runs/runs-model.ts";
export type FollowInputs = Omit<ActionInputs, "refresh"> & Readonly<{ entry: RunEntry; readAt: number }>;

/** Follows a stale run's terminal link when it is clicked. */
export type FollowClick = (event: ReactMouseEvent) => void;
