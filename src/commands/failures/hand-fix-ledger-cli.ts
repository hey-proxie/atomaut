#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: count the hand fixes on `main` -- changes the org should have made itself and a human-side session made
import { main } from "../../failures/hand-fix-ledger.ts";

process.exitCode = main();
