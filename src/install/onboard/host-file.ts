/**
 * Reads the host file onboard works from: its object, its tickets and clones, its text when it can be read, and the move of an old shape to the current one. Onboard refuses a file it cannot read by name, and never writes over it.
 */
import { describeMoves, planHostFix, writeHostFix } from "../migration/migrate-host.ts";
import { inHome } from "./home-paths.ts";
import { OnboardRefusalError } from "./run-inputs.ts";
import type { Session } from "./run-inputs.types.ts";

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The host file's `tickets` object, or `{}` when it has none.
 * @param host the host file as an object
 */
export const ticketsOf = (host: Record<string, unknown>): Record<string, unknown> => (isObject(host.tickets) ? host.tickets : {});

/**
 * The host file's clones, for the picker to pre-tick and keep. A host file that is absent holds none; one that exists and cannot be read, is not JSON or is not an object is REFUSED by name, as `currentHost`
 * refuses it, before the person is asked anything: an unreadable file is not an empty one.
 * @param hostFile the host file's path
 * @param dependencies the session's dependencies
 */
export function heldClones(hostFile: string, dependencies: Session): Record<string, string> {
  if (!dependencies.exists(hostFile)) return {};
  const clones = parseHostText(hostFile, textOrRefuse(hostFile, dependencies)).clones;
  return Object.fromEntries(Object.entries(isObject(clones) ? clones : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function textOrRefuse(hostFile: string, dependencies: Session): string {
  try {
    return dependencies.readFile(hostFile);
  } catch (error) {
    throw new OnboardRefusalError(`${hostFile} cannot be read (${(error as Error).message}), so onboard will not write over it. Fix its permissions, then run onboard again.`);
  }
}

/**
 * The host file's text as an object. REFUSES text that is not JSON or not an object, by name, so onboard never writes over it.
 * @param path the host file's path
 * @param text the host file's text
 */
function parseHostText(path: string, text: string): Record<string, unknown> {
  const parsed = jsonOrRefuse(path, text);
  if (!isObject(parsed)) throw new OnboardRefusalError(`${path} does not hold a JSON object`);
  return parsed;
}

function jsonOrRefuse(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new OnboardRefusalError(`${path} is not valid JSON, so onboard will not write over it. Fix or move it, then run onboard again.`);
  }
}

/**
 * The host file as an object, moved to the one shape first: an old key is moved into its provider block with a backup beside the file, exactly as
 * `doctor --fix` moves it. A file that would read differently after the move is refused, and nothing is written.
 * @param path the host file's path
 * @param dependencies the session's dependencies
 */
export async function currentHost(path: string, dependencies: Session): Promise<Record<string, unknown>> {
  const text = readHostText(path, dependencies);
  if (text === null) return {};
  const parsed = parseHostText(path, text);
  const fix = await planHostFix(text, dependencies.catalog());
  if (fix.kind === "refused") throw new OnboardRefusalError(`${path}: ${fix.reason}`);
  if (fix.kind === "nothing") return parsed;
  const backup = writeHostFix(path, text, { after: fix.text, mode: 0o600, now: dependencies.now(), write: (file, body) => dependencies.writeFile(file, String(body)) });
  dependencies.say.done(`Old settings in ${inHome(path, dependencies.home)} moved into its provider blocks (the old file is kept at ${inHome(backup, dependencies.home)})`, ...describeMoves(fix.moves));
  return JSON.parse(fix.text) as Record<string, unknown>;
}

/**
 * The host file's text, or null when it does not exist.
 * @param path the host file's path
 * @param dependencies the session's dependencies
 */
export function readHostText(path: string, dependencies: Session): string | null {
  try {
    return dependencies.readFile(path);
  } catch {
    return null;
  }
}
