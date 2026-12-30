/** The shapes of the real queue's modules as the tests load them. */

import type * as deliverOrQueueModule from "../../../prompt-session/deliver-or-queue.ts";
import type * as exitCodesModule from "../../../prompt-session/exit-codes.ts";
import type * as depthModule from "../../../prompt-session/queue-depth-refusals.ts";
import type * as queueOrderModule from "../../../prompt-session/queue-order.ts";
import type * as identityModule from "../../../prompt-session/sender-identity.ts";
import type * as stanceModule from "../../../prompt-session/stance-declaration.ts";
import type * as handoffQueueModule from "../../../ticket-mode/seat-prompt/handoff-queue.ts";

/** The real queue's modules, as the tests load them. */
export type RealModules = { session: typeof identityModule & typeof stanceModule & typeof depthModule & typeof deliverOrQueueModule & typeof queueOrderModule & typeof exitCodesModule; wake: typeof handoffQueueModule; };

/** The outcome of loading the real queue: its modules, or the reason it would not load here. */
export type RealLoad = { port: RealModules; } | { reason: string; };
