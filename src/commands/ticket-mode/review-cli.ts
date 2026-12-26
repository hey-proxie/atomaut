#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:review -- start the atomic reviewer for one pull request now, at its current head
import { reviewFromShell } from "../../ticket-mode/review-command.ts";

await reviewFromShell();
