#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: org-watch -- the org's clock. Hourly by default; `--weekly` renders the cost table.
import { main } from "../org-watch.ts";

main();
