import { changedFiles } from "../changed-files.ts";
import { refuseUnknownFlags } from "../cli-flags.ts";
import { CommandStopError } from "../processes/command-end.ts";

/**
 * The command line of `changed-files.ts`, for the workflow steps that cannot import it: it prints one path per line. It is a file of its own because that copy exports only what the toolchain's does.
 * @param argv the command line after the script name
 */
export function printChangedFiles(argv: string[]): void {
  const at = argv.indexOf("--");
  const ranges = at === -1 ? argv : argv.slice(0, at);
  refuseRangeFlags(ranges);
  if (argv.length === 0) {
    throw new CommandStopError("usage: node packages/guards/src/changed-files.ts <range...> [-- <pathspec...>]", 2);
  }
  console.log(changedFiles(ranges, { pathspec: at === -1 ? [] : argv.slice(at + 1) }).join("\n"));
}

/**
 * This command takes no flags of its own: the range before `--` is positional and never starts with a dash, and what comes after `--` is a git pathspec, not this wrapper's to validate.
 * @param ranges the arguments before `--`
 */
function refuseRangeFlags(ranges: string[]): void {
  refuseUnknownFlags([], {
    entry: new URL("../../commands/lib/changed-files-cli.ts", import.meta.url).href,
    argv: ranges,
    command: "node packages/guards/src/changed-files.ts",
  });
}
