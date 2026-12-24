/**
 * A fact an update meets every time, such as two folders that both stand, is said when it first holds (HEY-364): a small record beside `update-status.json` keeps what has been said, and a fact that no longer holds
 * leaves it, so it is said again if it comes back. A record that cannot be read or written means the fact is said.
 * @module
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { isRecord } from "../../lib/is-record.ts";

/** Says `line` on `say` unless `key` has been said since it began to hold; a null `line` says the fact holds no longer. */
export type StandingFacts = (key: string, line: string | null, say: (line: string) => void) => void;

/** The record of the tool home under `home`. */
export const standingFactsPath = (home: string): string => join(home, ".atomaut", "standing-facts.json");

/** The standing facts kept in the file at `path`. The folder is never made for it: that would be the tool home an update has yet to move. */
export function standingFacts(path: string): StandingFacts {
  return (key, line, say) => {
    const said = saidAt(path);
    if (line === null) {
      if (said[key] !== undefined) keep(path, Object.fromEntries(Object.entries(said).filter(([held]) => held !== key)));
      return;
    }
    if (said[key] === line) return;
    say(line);
    keep(path, { ...said, [key]: line });
  };
}

/** The facts the file at `path` says were said; none when it cannot be read as such. */
function saidAt(path: string): Record<string, unknown> {
  const read = attempt((): unknown => JSON.parse(readFileSync(path, "utf8")));
  return read.ok && isRecord(read.value) ? read.value : {};
}

/** Writes `said` to the file at `path`. A record that cannot be written is left: the fact is then said again next time. */
function keep(path: string, said: Record<string, unknown>): void {
  attempt(() => writeFileSync(path, `${JSON.stringify(said)}\n`, { mode: 0o600 }));
}
