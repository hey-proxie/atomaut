#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: order:verify -- is the order I was sent one the gate typed? Checks a wake:<session>:<epoch ms> id against the wake ledger.
import { main } from "./order-verify-program.ts";

try {
  process.exit(main());
} catch (error) {
  process.stderr.write(`order:verify failed: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(2);
}
