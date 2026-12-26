// @ts-check

import type { CodeHost } from "../../../plugins/contracts/code-host.ts";
import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";

/** Wraps the fake code host into the one the pool of a test uses. */
export type CodeHostWrap = (host: ReturnType<typeof createFakeCodeHost>) => CodeHost;

/** The settings a conflicting stack of a test is built with. */
export type ConflictingStackOver = { codeHost?: CodeHostWrap };
