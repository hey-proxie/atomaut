/** The `linear calls` row: the count of calls the board writes, and whether too many failed. */

import { join } from "node:path";

import type { PluginDependencies } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";
import { CALLS_FILE, describeCounts, isFlagged, readCounts } from "../calls/call-log.ts";
import type { CallsFile, CallsText, CodedError } from "../checks.types.ts";
import { failed, ok } from "./check-row.ts";

/** What a person does when the calls count cannot be read: the board writes it afresh after its next call to Linear. */
const UNKNOWN_FIX = `remove the file; the board writes ${CALLS_FILE} afresh with its next call to Linear, and the row reads the rate again`;

/** Whether a read failed because the file is not there (ENOENT), as against a file that is there and could not be read.
 *
 * @param error the error the read threw
 */
const isMissing = (error: unknown): boolean =>
  (error as CodedError | null)?.code === "ENOENT" || (Error.isError(error) && /ENOENT/.test(error.message));

/**
 * The board's calls to Linear over the last hour (A11-359): the count the board writes beside its state (`call-log.ts`), flagged when more than one call in a hundred failed. A board that has made no call in the hour, or has
 * never written the count, has nothing to flag. A count that is there and cannot be read or parsed fails: the health it reports is unknown, not fine.
 *
 * @param dependencies the board's state directory, its file reader and its repairs
 * @param now the time the count is read at, in milliseconds
 */
export function callsCheck(dependencies: Pick<PluginDependencies, "readFile" | "stateDir" | "repairs">, now: number = Date.now()): PluginCheck {
  const path = join(dependencies.stateDir, CALLS_FILE);
  const read = readCallsFile(path, dependencies);
  return "ok" in read ? read : countsCheck(read.text, now, { path, repairs: dependencies.repairs });
}

const CALLS_ROW = "linear calls";

/**
 * The text of the calls count at `path` as `dependencies` read it, or the row to answer with when there is none to read. Only a file that is not there means "no call yet"; one that is there and cannot be read leaves the board's Linear health unknown, which is not a pass.
 *
 * @param path the calls count's file
 * @param dependencies the reader and the repairs the row is answered with
 */
function readCallsFile(path: string, dependencies: Pick<PluginDependencies, "readFile" | "repairs">): CallsText | PluginCheck {
  try {
    return { text: dependencies.readFile(path) };
  } catch (error) {
    if (isMissing(error)) return ok(CALLS_ROW, "the board has recorded no call to Linear yet");
    return unknownCalls(`${CALLS_FILE} could not be read (${Error.isError(error) ? error.message : String(error)}), so whether the board's calls to Linear fail is unknown`, { path, repairs: dependencies.repairs });
  }
}

/** The row for the calls count written as `text`, as it reads at `now`; `file` is where it is kept, and the repairs to offer for one that is no count. */
function countsCheck(text: string, now: number, file: CallsFile): PluginCheck {
  const counts = readCounts(text);
  if (counts === null) return unknownCalls(`${CALLS_FILE} is not a count of calls, so whether the board's calls to Linear fail is unknown`, file);
  if (now - counts.at >= counts.windowMs) return ok(CALLS_ROW, "the board has made no call to Linear in the last hour");
  const said = describeCounts(counts);
  return isFlagged(counts)
    ? failed(CALLS_ROW, said, "the board's connections to Linear are failing: read its journal for the `Linear: a call failed` lines and their reasons (`ECONNRESET`, `UND_ERR_SOCKET`, a timeout)")
    : ok(CALLS_ROW, said);
}

/** The calls count's row, failed with `detail`, and the repair {@link UNKNOWN_FIX} asks of a person, where the deps give repairs (A11-500): the file moved aside, so the board writes it afresh and nothing is lost.
 *
 * @param detail why the row fails
 * @param file the calls count's file, and the repairs this run has
 * @param file.path the calls count's file
 * @param file.repairs the repairs this run has, when it has any
 */
function unknownCalls(detail: string, { path, repairs }: CallsFile): PluginCheck {
  const row = failed(CALLS_ROW, detail, UNKNOWN_FIX);
  return repairs === undefined ? row : { ...row, repair: repairs.guarded(`move ${path} aside, so the board writes it afresh`, () => `moved ${path} to ${repairs.moveAside(path)}`) };
}
