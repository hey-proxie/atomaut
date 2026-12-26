#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: outside-nightly -- run the project's nightly org jobs from this repository's own workflow, when the project's `outside.nightly` is on
import { main } from "../../outside/outside-nightly.ts";

main();
