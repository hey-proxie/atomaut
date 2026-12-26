#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: list the paths a range changed, BOTH SIDES OF A RENAME
import { printChangedFiles } from "../../lib/git/print-changed-files.ts";

printChangedFiles(process.argv.slice(2));
