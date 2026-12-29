import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { Holds } from "../merge-holds/decide.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PullHoldDependencies } from "./pull-hold-route.types.ts";

/** What the board of `pull-hold-route.test.ts` is made over. */
export type World = Readonly<{ record?: Partial<PullRecord>; holds?: Holds; entries?: Entry[]; over?: Partial<PullHoldDependencies> }>;
