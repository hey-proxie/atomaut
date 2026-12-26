#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the project's trunk jobs (close rows, revert guard, liveness) run from outside the project, behind `outside.trunk` in `.agent-org/decisions.json`
import { main } from "../../outside/outside-trunk.ts";

main();
