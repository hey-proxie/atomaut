/** Every program of the command table does something when it is started: the commands for the host, its sessions and the reports. The control is in `programs-start.e2e.test.ts`. */
import { test } from "node:test";

import { assertGroupStarts } from "./programs-start.test.support.ts";

test("every program of the command table that is for the host, its sessions or the reports does something when it is started", () => assertGroupStarts("host and reports"));
