#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print the pipeline's sections -- trunk, open PRs, stalled work, red checks on merged PRs, this host, and (#790) branch prefixes
import { main } from "../../queue/queue-table.ts";

main();
