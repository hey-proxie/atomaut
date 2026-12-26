#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: classify every /tmp entry this host leaks, and remove only the ones an authority calls dead
import { main } from "./prune-tmp-program.ts";

await main();
