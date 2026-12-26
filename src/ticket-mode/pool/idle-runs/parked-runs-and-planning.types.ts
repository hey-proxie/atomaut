import type { Release } from "../index.types.ts";

/** A held plan attachment, released or failed by the test. */
export type HeldAttachment = { release: Release; fail: (error: Error) => void };
