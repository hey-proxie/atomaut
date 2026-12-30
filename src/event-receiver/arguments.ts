/**
 * The receiver's command line: a port, a secret file and a queue, and nothing that chooses the host.
 */

import { isAbsolute } from "node:path";

import type { ReceiverArguments } from "../event-receiver.types.ts";

const USAGE = "node src/event-receiver.ts --port <n> --secret-file <abs path> --queue <abs path>";

/**
 * `--flag value` or `--flag=value` for exactly `--port`, `--secret-file` and `--queue`; there is deliberately no `--host`.
 * @param argv the command-line arguments after the script's path
 */
export function parseArguments(argv: string[]): ReceiverArguments {
  const values = flagValues(argv);
  const [portText, secretFile, queue] = [requiredFlag(values, "port"), requiredFlag(values, "secret-file"), requiredFlag(values, "queue")];
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port > 65_535) throw new Error(`--port ${portText} is not a port`);
  const paths = { "secret-file": secretFile, queue };
  for (const [name, path] of Object.entries(paths)) if (!isAbsolute(path)) throw new Error(`--${name} must be an absolute path, got ${path}`);
  return { port, secretFile, queue };
}

/**
 * The value the flag `name` was given.
 * @param values the flags read from the command line
 * @param name the flag's name, without its dashes
 * @throws {Error} naming the flag when it was not given
 */
function requiredFlag(values: ReadonlyMap<string, string>, name: string): string {
  const value = values.get(name);
  if (value === undefined) throw new Error(`--${name} is required: ${USAGE}`);
  return value;
}

function flagValues(argv: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) index += storeFlagAt(values, argv, index);
  return values;
}

/**
 * Stores the flag at `index` and returns 1 when its value was the next argument, so the loop skips that argument, else 0.
 * @param values the flags read so far
 * @param argv the command-line arguments
 * @param index where the flag is
 */
function storeFlagAt(values: Map<string, string>, argv: string[], index: number): number {
  const joined = /^--([a-z-]+)=(.*)$/.exec(argv[index]);
  const name = joined?.[1] ?? /^--([a-z-]+)$/.exec(argv[index])?.[1];
  if (name === undefined || !["port", "secret-file", "queue"].includes(name)) throw new Error(`unknown argument ${argv[index]}: ${USAGE}`);
  const value = joined ? joined[2] : argv[index + 1];
  if (value === undefined) throw new Error(`--${name} needs a value: ${USAGE}`);
  values.set(name, value);
  return joined ? 0 : 1;
}
