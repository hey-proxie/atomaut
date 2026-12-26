#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:hook -- the Stop and PreToolUse hook every ticket-mode worker runs under: `ticket:hook stop|pre-tool-use <ticket dir>`
import { exitWith, main, readStdin } from "../../ticket-mode/hook.ts";

exitWith(main(readStdin(), process.argv.slice(2)));
