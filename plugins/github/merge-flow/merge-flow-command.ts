// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the `merge flow` row for one organisation, from a checkout (A11-274) -- every repository of it, as `gh` acts on this machine
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { commandExecAsync } from "../calls/command-exec.ts";
import { asyncGhRunner } from "../gh.ts";
import { mergeFlowRow, readingsOf } from "./merge-flow-checks.ts";
import type { CommandOwner } from "./merge-flow-command.types.ts";

const REFUSED = 2;

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const [flag, owner, ...rest] = process.argv.slice(2);
  if (flag !== "--owner" || owner === undefined || rest.length > 0) {
    console.error("usage: node plugins/github/merge-flow/merge-flow-command.ts --owner <organisation>");
    process.exitCode = REFUSED;
  } else {
    await noteMergeFlowOwner({ owner });
  }
}

/**
 * It reads what doctor's row reads (`merge-flow/merge-flow-checks.ts`), as whichever account `gh` acts as on this machine: on an agents host that is the workers' `gh` wrapper.
 * @param options what the command was asked to read
 * @param options.owner the organisation whose repositories are read
 */
async function noteMergeFlowOwner({ owner }: CommandOwner): Promise<void> {
  const readings = await readingsOf([owner], [], asyncGhRunner({ execAsync: commandExecAsync }));
  if (readings.repositories.length === 0 && readings.unlisted.length === 0) {
    console.error(`${owner} is not an organisation the account gh acts as here can list, or it has no repository`);
    process.exitCode = REFUSED;
  } else {
    printRow(mergeFlowRow(readings));
  }
}

/** Prints the `row` doctor draws and exits 1 while it fails, 0 when it holds. */
function printRow(row: ReturnType<typeof mergeFlowRow>): void {
  console.log(`${row.ok ? "ok" : "FAIL"} ${row.name}: ${row.detail}${row.fix === null ? "" : `\nfix: ${row.fix.replaceAll(' | ', '\n     ')}`}`);
  process.exitCode = row.ok ? 0 : 1;
}
