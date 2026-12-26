#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: fleet-gated-nightly -- gather the open fleet-gated rows (no model), post the examined count as a fact on #914, then wake `orchestrator` to run the by-row batch #914's bar requires.
import { main } from "../../readings/fleet-gated-nightly.ts";

main();
