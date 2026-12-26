// @ts-check

import type { World } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";

/** The world, with its code host able to be asked about every repository the board reviews, and `person`: the pull request a person opened in the first of them (#2311, the open one of the incident). */
export type Reviewing = World & Readonly<{ person: string; repository: string }>;
