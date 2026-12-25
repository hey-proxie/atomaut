// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads one file through an injected `read` and spawns nothing; no tracker, token or process is reached.
/**
 * agent-org#902 (Move 3 option of a11ign/a11ign#4505): HOW A WAKE CLASS IS SERVED, CHOSEN BY THE PROJECT IN ONE FILE.
 *
 * `.agent-org/seats.json` is `{ "<cause>": "seat" | "run" }`: `seat` is the standing seat that is prompted today, `run` is a one-shot decision run
 * (`decision-run/run.ts`). A project that has no such file is served by its seats, exactly as before this module existed.
 *
 * EVERY DOUBT READS `seat`, and it is the only direction a doubt may read:
 *   - no file, or a file that is `{}`                                  -> `seat`, quietly (the project has not chosen);
 *   - a file that cannot be read, is not JSON or is not an object      -> EVERY class is `seat` and ONE line names the file;
 *   - a cause the file does not name                                   -> `seat`;
 *   - a value that is not exactly "seat" or "run"                      -> that cause is `seat` and ONE line names the file and the cause;
 *   - a cause the registry (`decision-run/registry.ts`) does not hold  -> `seat`, even where the file says `run`: nothing exists to run it.
 * A diagnostic never carries what the file held (the text is configuration somebody wrote, and `readSwitches` in `decision-provider.ts` keeps the same rule).
 *
 * THE ONE-LINE REVERT is deleting the file, or setting the cause to `seat`. NO WAKE PATH CALLS {@link seatModeOf} YET: this row is the option and the
 * reading of it, and a caller is a later row.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SeatMode, SeatModeDependencies, SeatsRead, ErrorWithCode } from "./seat-mode.types.ts";


const SEATS_FILE = join(".agent-org", "seats.json");
/**
 * The project's seats file, relative to the project root.
 * @param projectDirectory The project's root directory.
 */
export const seatsPath = (projectDirectory: string): string => join(projectDirectory, SEATS_FILE);



const processWarned = new Set<string>();
const printLine = (line: string): void => { process.stderr.write(`${line}\n`); };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * How `cause` is served: `run` only when the registry holds it AND the file says exactly `run`; every other state is `seat`. Only a property the file
 * names itself counts: `__proto__`, `constructor` and the rest of `Object.prototype` are not causes the file named.
 * @param cause The cause whose class is read.
 * @param dependencies The seats file, the registry and the diagnostic sink.
 */
export function seatModeOf(cause: string, dependencies: SeatModeDependencies): SeatMode {
  if (!dependencies.known.has(cause)) return "seat";
  const seats = readSeats(dependencies);
  if (seats === null || !Object.hasOwn(seats, cause)) return "seat";
  const value = seats[cause];
  if (value === "run") return "run";
  if (value !== "seat") {
    say(dependencies, `${dependencies.path}\0${cause}`, `${dependencies.path} gives the cause ${JSON.stringify(cause)} a value that is not "seat" or "run", so it is served by its standing seat`);
  }
  return "seat";
}

function say(dependencies: SeatModeDependencies, key: string, what: string): void {
  const warned = dependencies.warned ?? processWarned;
  if (warned.has(key)) return;
  warned.add(key);
  (dependencies.diagnostic ?? printLine)(`atomaut: seat-mode: ${what}`);
}

/**
 * The file's object, or `null` when it is absent or cannot be used (and ONE line says so, unless it is simply absent).
 * @param dependencies The seats file, the registry and the diagnostic sink.
 */
function readSeats(dependencies: SeatModeDependencies): Record<string, unknown> | null {
  const read = parsedSeatsOf(dependencies);
  if ("error" in read) return unusableSeats(read.error, dependencies);
  if (!isRecord(read.parsed)) {
    say(dependencies, dependencies.path, `${dependencies.path} is not an object of "seat" and "run" values, so every wake class is served by its standing seat`);
    return null;
  }
  return read.parsed;
}

function parsedSeatsOf(dependencies: SeatModeDependencies): SeatsRead {
  try {
    return { parsed: JSON.parse(String((dependencies.read ?? readFileSync)(dependencies.path, "utf8"))) };
  } catch (error) {
    return { error: error };
  }
}

function unusableSeats(error: unknown, dependencies: SeatModeDependencies): null {
  if ((error as ErrorWithCode)?.code === "ENOENT") return null;
  say(dependencies, dependencies.path, `${dependencies.path} could not be read as JSON, so every wake class is served by its standing seat`);
  return null;
}
