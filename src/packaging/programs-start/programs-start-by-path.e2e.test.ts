/** Every program of the command table does something when it is started: those outside `src/commands/`, most of which something starts by path. The control is in `programs-start.e2e.test.ts`. */
import { test } from "node:test";

import { assertGroupStarts } from "./programs-start.test.support.ts";

test("every program of the command table that is outside src/commands/ does something when it is started", () => assertGroupStarts("started by path"));
