/** The words of one reply: its flags and its text, from the arguments or stdin. */
import { parseArgs } from "node:util";

import type { CommandLine } from "../reply-cli.types.ts";

/** Returns what is on stdin; "" for a terminal, which would otherwise hang waiting for a person */
export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks = await Array.fromAsync(process.stdin);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Returns the parsed arguments; the text is undefined when it is to be read from stdin
 * @param argv the arguments after the script
 */
export function parseCommandLine(argv: string[]): CommandLine {
  const { values, positionals } = parseArgs({ args: argv, options: { to: { type: "string" }, "dry-run": { type: "boolean" } }, allowPositionals: true });
  return { text: positionals.length > 0 ? positionals.join(" ") : undefined, replyTo: values.to, dryRun: values["dry-run"] === true };
}
