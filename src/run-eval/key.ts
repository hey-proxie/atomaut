// @ts-check
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import { EVAL_SWITCHES } from "./worker.ts";

/** A key named for a run: its dotted name in the host file and whether it is on. */
export type KeySetting = Readonly<{ name: string; on: boolean }>;

/**
 * The switches a run may set: the host file's entries marked `switch` that the eval hands its worker. PURE.
 * @param schema the host file's config schema entries
 * @param handed the switch names the eval hands its worker
 */
export const switchesOf = (schema: readonly SchemaEntry[], handed: readonly string[] = EVAL_SWITCHES): string[] =>
  schema.filter((entry) => entry.file === "host.json" && entry.switch === true && handed.includes(entry.key)).map((entry) => entry.key);

/**
 * `<key>=on` or `<key>=off`, as `--key` takes it, against the switches the eval hands its worker. THROWS naming what is wrong. PURE.
 * Only a switch the worker is handed can be named, so neither a typo nor a switch the eval does not hand on runs a whole set with nothing changed.
 * @param text the `--key` value
 * @param schema the host file's config schema entries
 * @param handed the switch names the eval hands its worker
 */
export function parseKey(text: string, schema: readonly SchemaEntry[], handed: readonly string[] = EVAL_SWITCHES): KeySetting {
  const found = /^([A-Za-z0-9_.]+)=(on|off)$/.exec(text);
  if (found === null) throw new Error(`--key ${text} is not <key>=on or <key>=off`);
  const switches = switchesOf(schema, handed);
  if (!switches.includes(found[1])) throw new Error(`--key ${found[1]} is not a switch the eval hands its worker; the switches it hands on are ${switches.join(", ")} (EVAL_SWITCHES, src/run-eval/worker.ts)`);
  return { name: found[1], on: found[2] === "on" };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The host file's text with `key` set to true or false, every object on its path made where it is missing. THROWS when a part of the path is not an object. PURE.
 * The key is set only in the eval's own read of the host file, never in the file itself, so the board's own settings are untouched.
 * @param hostText the host file's text
 * @param key the key to set, and whether it is on
 */
export function withKey(hostText: string, key: KeySetting): string {
  const host: unknown = JSON.parse(hostText);
  if (!isObject(host)) throw new Error("the host file is not a JSON object");
  const parts = key.name.split(".");
  let at: Record<string, unknown> = host;
  for (const [index, part] of parts.slice(0, -1).entries()) {
    at[part] ??= {};
    at = requireObject(at[part], `${parts.slice(0, index + 1).join(".")} in the host file is not an object, so ${key.name} cannot be set`);
  }
  at[parts[parts.length - 1]] = key.on;
  return JSON.stringify(host);
}

/** `value` when it is an object. THROWS `refusal` when it is not. PURE. */
function requireObject(value: unknown, refusal: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(refusal);
  return value;
}
