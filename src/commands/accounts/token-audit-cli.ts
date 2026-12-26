#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: token-audit -- what the org actually spent, read from the transcripts it already writes.
import { main } from "../../accounts/token-audit.ts";

main();
