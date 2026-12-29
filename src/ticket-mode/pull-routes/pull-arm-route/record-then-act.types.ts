import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import type { PullRef } from "../index.types.ts";
import type { ConditionsWaiting } from "../pull-arm-route.types.ts";

/** Everything an arm that ends a hand hold on an unapproved head has read and checked. */
export type Waiting = ConditionsWaiting & Readonly<{ key: string; pull: PullRef; record: PullRecord }>;
