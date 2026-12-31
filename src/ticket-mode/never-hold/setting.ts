// @ts-check
/** module: `tickets.neverHold`, the paths that never hold a run (HEY-319), read from the host file and refused by name. PURE. */
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";

const FIELD = "tickets.neverHold";
const SHAPE = "a path, or \"<folder>/**\" for a folder and everything under it, either with a \"<repo>:\" prefix naming one of `clones`";

/** `tickets.neverHold` as the host file gives it in `value`, for a machine that clones `repos`, and none when it is absent. */
export function neverHoldOf(value: unknown, repos: readonly string[]): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(FIELD, `must be a list, each ${SHAPE}, not ${JSON.stringify(value)}`);
  return Object.freeze(value.map((entry: unknown, index) => {
    if (typeof entry !== "string" || !isEntry(entry, repos)) throw new TicketSettingsRefusalError(`${FIELD}[${index}]`, `must be ${SHAPE}, not ${JSON.stringify(entry)}`);
    return entry;
  }));
}

/** Whether `entry` is one of the two accepted forms, under a repository of `repos` when it names one. PURE. */
function isEntry(entry: string, repos: readonly string[]): boolean {
  const colon = entry.indexOf(":");
  if (colon !== -1 && !repos.includes(entry.slice(0, colon))) return false;
  return isPlainPath(entry.slice(colon + 1).replace(/\/\*\*$/, "").split("/"));
}

/** Whether `segments` are those of a file's path, or of a folder's before its `/**`: relative, with no `..`, no glob and no trailing `/`. PURE. */
const isPlainPath = (segments: readonly string[]): boolean => segments.every((segment) => segment !== "" && segment !== ".." && !segment.includes("*"));
