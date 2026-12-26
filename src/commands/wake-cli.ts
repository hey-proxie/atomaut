#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: wake -- deliver work-gate's orders to the sessions that can take them. The other half of #912.
import { main } from "../wake.ts";

await main();
