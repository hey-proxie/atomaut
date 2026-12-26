#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: work-gate -- is there work for any session? One cheap read; a wake order per line when yes.
import { main } from "./work-gate-program.ts";

main();
