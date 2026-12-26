#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:capture -- capture one route of the board at a size, as a PNG: a throwaway instance and board on free ports, paired, captured, and removed
import { runFromCommandLine } from "../../ticket-mode/capture-command.ts";

runFromCommandLine();
