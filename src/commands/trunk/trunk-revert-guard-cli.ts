#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compare main's before/after state on a merge and refuse one that silently deletes prior work
import { main } from "../../trunk/trunk-revert-guard.ts";

main();
