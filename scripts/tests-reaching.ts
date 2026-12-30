#!/usr/bin/env node
/** `node scripts/tests-reaching.ts <checkout> <file>...` prints what {@link testsReaching} answers, as JSON. The tool does not ship `scripts/`, so `break-check` starts the checkout's own copy. */
import { testsReaching } from "./check-changed/tests-reaching-program.ts";

const [root, ...files] = process.argv.slice(2);
process.stdout.write(JSON.stringify(testsReaching(root, files)));
