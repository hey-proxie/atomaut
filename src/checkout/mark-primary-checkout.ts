#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: mark or query whether this checkout is the fleet-driving primary, which the hooks read
import { main } from "./mark-primary-checkout-program.ts";

main();
