#!/usr/bin/env node
/** `node src/monitoring/read-door/install/probe-program.ts <socket>`: exit 0 once the door answers, for the install steps, which are synchronous. */
import { awaitDoor } from "./probe.ts";

await awaitDoor(process.argv[2] ?? "");
