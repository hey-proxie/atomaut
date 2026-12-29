// @ts-check
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { StartKind } from "../reviewer-start-attempts.types.ts";

/** The start of a head that is recorded: the head, how it is started, and whether it was adopted, not started here. */
export type RecordStartRequest = Readonly<{ url: string; head: string; kind: StartKind; adopted: boolean }>;

/** Whether a head was recorded before its start, and the look that was kept before it. */
export type RecordedStart = Readonly<{ recordedBefore: boolean; earlierLook: Look | undefined }>;
