/** Every program of the command table does something when it is started: the commands that handle a piece of work. The control is in `programs-start.e2e.test.ts`. */
import { test } from "node:test";

import { assertGroupStarts } from "./programs-start.test.support.ts";

test("every program of the command table that handles a piece of work does something when it is started", () => assertGroupStarts("work"));
