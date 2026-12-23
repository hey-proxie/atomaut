// @ts-check
/** The key never leaves the plugin: it is sent only to Linear (`linear.ts`). */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { FinalRefusal } from "../../src/plugins/manifest.ts";

/** Where the tracker's key is read from: the macOS Keychain by service name, or a mode-600 file. */
export type KeySource = Readonly<{ keychain: string } | { path: string }>;

/** The Keychain service the key is read from when the block names none. */
export const DEFAULT_KEYCHAIN_SERVICE = "agent-org-linear";

const KEY_SHAPE = "must be { \"keychain\": \"<service>\" } or { \"path\": \"/abs/file\" }";
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A refusal saying `message` that a restart cannot mend: `ticket:serve` and `ticket:ui` read `final: true` off what `create` throws, and exit 2 instead of being restarted.
 * @param message what the refusal says to the person
 */
const finalRefusal = (message: string): FinalRefusal => Object.assign(new Error(message), { final: true as const });

/** `security find-generic-password` exits with this status when the item does not exist (errSecItemNotFound); a locked Keychain and every other failure use another. */
const KEYCHAIN_ITEM_NOT_FOUND = 44;

/** The file errors that only a person mends, by writing or changing the file. */
const FINAL_FILE_ERRORS = new Set(["ENOENT", "EACCES", "EISDIR"]);

/**
 * Whether a value names a Keychain service and no file.
 * @param value the block's `key` setting as the host file holds it
 */
const isKeychainKey = (value: unknown): value is { keychain: string } => isObject(value) && typeof value.keychain === "string" && value.keychain !== "" && value.path === undefined;

/**
 * A key's source, from the block's `key` setting as the host file holds it. Absent is the Keychain's default service. REFUSES a shape that is neither a service nor an absolute path.
 * The setting reaches the plugin raw, so its shape is judged here, when `create` is called at start and when doctor checks it.
 * @param value the block's `key` setting as the host file holds it, or undefined when absent
 * @param field the setting's name in the host file, used in refusals
 */
export function keySource(value: unknown, field = "tickets.providers.tracker.key"): KeySource {
  if (value === undefined) return { keychain: DEFAULT_KEYCHAIN_SERVICE };
  if (isKeychainKey(value)) return { keychain: value.keychain };
  if (isObject(value) && value.keychain === undefined) {
    if (typeof value.path !== "string" || !isAbsolute(value.path)) throw finalRefusal(`${field}.path must be an absolute path, such as "/home/me/.config/linear.key", not ${JSON.stringify(value.path)}`);
    return { path: value.path };
  }
  throw finalRefusal(`${field} ${KEY_SHAPE}`);
}

/**
 * Where a source lives, in words a row of doctor's reads: `Keychain service agent-org-linear`, or the file's path.
 * @param source where the key is read from
 */
export const describeSource = (source: KeySource): string => ("keychain" in source ? `Keychain service ${source.keychain}` : source.path);

/**
 * Where a source lives, in words a sentence of onboard's reads: `the Keychain service agent-org-linear`, or `the file /k/linear.key`.
 * @param source where the key is read from
 */
export const placeOf = (source: KeySource): string => ("keychain" in source ? `the Keychain service ${source.keychain}` : `the file ${source.path}`);

/**
 * The key, from where the host file says it lives. `security` prints the secret on stdout, which this returns and never logs.
 * @param source where the key is read from
 * @param security runs `security` with these arguments and returns its stdout
 * @param read returns the text of the file at a path
 */
export function readLinearKey(source: KeySource, security: (args: string[]) => string = (args) => execFileSync("security", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
  read: (path: string) => string = (path) => readFileSync(path, "utf8")): string {
  const key = readStoredKey(source, security, read).trim();
  if (key === "") throw finalRefusal(`ticket mode: the Linear key at ${"keychain" in source ? `Keychain service ${source.keychain}` : source.path} is empty`);
  return key;
}

/**
 * The text kept at `source`: asked of `security` for the Keychain, and `read` from a file. REFUSES, by the source's name, one that cannot be read, and says whether a restart can mend it.
 * @param source where the key is read from
 * @param security runs `security` with these arguments and returns its stdout
 * @param read returns the text of the file at a path
 */
function readStoredKey(source: KeySource, security: (args: string[]) => string, read: (path: string) => string): string {
  try {
    return "keychain" in source ? security(["find-generic-password", "-s", source.keychain, "-w"]) : read(source.path);
  } catch (error) {
    throw "keychain" in source ? keychainRefusal(source.keychain, error) : fileRefusal(source.path, error);
  }
}

/**
 * The refusal of a read of Keychain `service` that failed with `error`: final only for a missing item. A locked Keychain is read again at the next start.
 * @param service the Keychain service that was read
 * @param error what the failed read threw
 */
function keychainRefusal(service: string, error: unknown): Error {
  const status = fieldOf(error, "status");
  if (status === KEYCHAIN_ITEM_NOT_FOUND) return finalRefusal(`ticket mode: no Linear key in the Keychain under ${service}. Store one with: security add-generic-password -a "$USER" -s ${service} -w`);
  const said = String(fieldOf(error, "stderr") ?? (error instanceof Error ? error.message : "")).trim().split("\n")[0] ?? "";
  return new Error(`ticket mode: the Keychain could not be read for ${service} (security exited ${String(status ?? "with no status")}: ${said}); a locked Keychain is read again at the next start`);
}

/**
 * The refusal of a read of the key file at `path` that failed with `error`: final for a file that is missing, forbidden or a directory, which only a person mends.
 * @param path the key file that was read
 * @param error what the failed read threw
 */
function fileRefusal(path: string, error: unknown): Error {
  const code = fieldOf(error, "code");
  const message = `ticket mode: the Linear key file ${path} cannot be read`;
  if (typeof code === "string" && FINAL_FILE_ERRORS.has(code)) return finalRefusal(message);
  return new Error(`${message} (${String(code ?? "unknown error")}); it is read again at the next start`);
}

/**
 * The field `name` of a thrown `error`, such as the `status` of a failed program or the `code` of a failed read.
 * @param error what was thrown
 * @param name the field to read off it
 */
const fieldOf = (error: unknown, name: string): unknown => (isObject(error) || error instanceof Error ? (error as Record<string, unknown>)[name] : undefined);
