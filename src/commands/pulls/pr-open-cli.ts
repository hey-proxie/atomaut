#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check a PR body's Acceptance/Closes with the tree's own parser before gh pr create/edit sends it
import { launchGate } from "../../board/board-snapshot-scope.ts";
import { EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { runFromCli } from "../../pulls/pr-open.ts";

if (launchGate(`pr-open ${process.argv[2] ?? ""}`.trim())) {
  process.exitCode = EXIT_NOTHING_SENT;
} else {
  process.exitCode = await runFromCli(process.env);
}
