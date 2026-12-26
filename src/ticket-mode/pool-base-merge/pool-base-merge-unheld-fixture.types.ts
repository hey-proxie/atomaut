// @ts-check

import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a test says of its world: what the feedback on the lone pull request reads (`pull`), the rest of it (`seed`), and the queue, which holds no ticket unless one is given. */
export type LoneOptions = Readonly<{ pull?: FakePull["feedback"]; seed?: Partial<FakePull>; queue?: Queue }>;
