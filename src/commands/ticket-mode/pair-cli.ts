#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:pair -- print the codes that pair a new device: one for the board page (`ticket:ui`), one for the worker terminal (herdr web ui), or both (A11-93). `--board` prints the board's only, `--terminal` the terminal's only.
import { runFromCommandLine } from "../../ticket-mode/pair-command.ts";

await runFromCommandLine();
