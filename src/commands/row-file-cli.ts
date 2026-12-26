#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse to file a backlog row via `gh issue create` when its body is missing a required section, or board/label it wrong -- see #844's own addition below for the second half
import { main } from "../row-file.ts";

try {
  await main();
} catch (error) {
  process.stderr.write(`row-file: failed before anything was filed: ${Error.isError(error) ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
