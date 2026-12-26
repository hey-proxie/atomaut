#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run one of a project's weekly reports (CI health, token cost, weekly review, the outsider verdict) from outside the project, behind `outside.reports` in `.agent-org/decisions.json`
import { main } from "../../outside/outside-reports.ts";

main();
