// @ts-check

import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { CodeHostWrap } from "./pool-restack-order.types.ts";

/** The blocker a stacked run is set on: its ticket's key, and the branch of the run below it. */
export type StackBlocker = { key: string; branch: string };

/** What a stacked run of a test is built from: its key, its pull request, the run below it, and the fields laid over it. */
export type StackedRunGiven = Readonly<{ key: string; url: string; blocker: StackBlocker; over?: Record<string, unknown> }>;

/** What a test's world is built with: its entries, its code host, the next member's fields and the head a branch moves to. */
export type WorldOver = { entries?: (entries: Record<"bottom" | "next", Entry>) => Entry[]; codeHost?: CodeHostWrap; next?: Record<string, unknown>; headAfterUpdate?: string };

/** A fake code host that keeps the calls made to it, in order. */
export type CallLog = { calls: string[] };
