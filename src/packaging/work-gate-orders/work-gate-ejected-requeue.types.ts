import type { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import type { Decision, ItemRef } from "../../ticket-port/port.ts";

/** The fixture's overrides for one pull request and the merge queue around it, each field defaulting to a clean one. */
export type World = {
  number?: number;
  changed?: string[];
  /** The failing job's own lines (without the `job\tstep\t` prefix): the file its location names decides own or not. */
  log?: string[];
  /** How many `failed_checks` entries the head has had, newest last. */
  entries?: number;
  /** The queue's runs, as the code host hands them over. */
  groups?: { head_branch: string; conclusion: string | null; created_at: string }[];
  /** The marker comment is already on the pull request. */
  recorded?: boolean;
  /** The arm is accepted but the pull request then reads unarmed. */
  armRefused?: boolean;
  body?: string;
  /** The labels the pull request carries: none is the holder-less shape (a11ign#5115), `hold:<who>` is a hold. */
  labels?: string[];
};

/** The fixture's overrides for one tick, plus the tick's own canary state and clock. */
export type TickInput = World & { state?: ReturnType<typeof emptyCanaryState>; now?: number };

/** A decision the fake code host recorded on a pull request, with the reference of the item it went to. */
export type PostedDecision = { ref: ItemRef; decision: Decision };
