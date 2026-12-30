// @ts-check

import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { deadlineOf } from "../../board-view/waits/wait-deadline.ts";

/** The options a waiting run of the wait tests is given. */
export type WaitOptions = Readonly<{
  /** What `fleet job status fj-1 --json` prints, asked at every read with the test's clock. */
  fleet?: (now: number) => string;
  codeHost?: ReturnType<typeof createFakeCodeHost>;
  types?: Map<string, string>;
  /** The deadline the outcome gives. */
  until?: string;
}>;

/** A waiting run, read for the working note it has, which gives the deadline of its wait. */
export type WaitingRunRead = Readonly<{ working: () => Parameters<typeof deadlineOf>[0] | undefined }>;
