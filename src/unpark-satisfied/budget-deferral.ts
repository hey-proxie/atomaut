/**
 * The budget deferral of an un-park: a row the tick's read budget refused is held for a while, and the holds are kept in the repository's state file so the next tick reads them.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { stateEntryPath } from "../host/host-config.ts";
import { REPO } from "../project/project-identity.ts";

/** The refusal `gh-conditional.ts` throws for a read past the tick's cap (`refusalOf`): `gate-budget: refused \`gh <cause>\` at n/60 points`. Restated because the budget is the gate's; `unpark-satisfied.test.ts` makes `meteredRun` throw one and reads it with this. */
export const BUDGET_REFUSAL = /^gate-budget: refused /;
/** How long a row refused for budget is left alone: about six ticks (the tick runs some 26 times an hour), so a row waits minutes and not forever, and an hour holds four attempts and not twenty. */
export const BUDGET_DEFER_MS = 15 * 60_000;
/** The state entry that remembers a deferral between ticks, one object of `<repo>#<number>` to the epoch ms the row may be asked again. Each tick is its own process, so the deferral lives in a file that a later tick reads. */
export const DEFERRED_FILE = "unpark-deferred.json";

/** Which rows are held for budget: `until` is when row `number` may be asked again (`null` when it is not held), `hold` records a deferral. */
export type Deferral = { until: (number: number) => number | null, hold: (number: number, untilMs: number) => void };

type DeferralFileIo = { read: (path: string) => string; write: (path: string, text: string) => void };
type DeferralStore = { load: () => Record<string, number>; hold: (key: string, untilMs: number) => void };

const deferralFileIo: DeferralFileIo = {
  read: (path) => readFileSync(path, "utf8"),
  write: (path, text) => {
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  },
};

/**
 * THE DEFERRALS OF ONE REPOSITORY, in a file. Read on first use and written whenever a row is held (entries already past are dropped then, so the file does not grow); a file that cannot be read is
 * "nothing is held", and one that cannot be written leaves the row to be asked again next tick, which is what happened before this existed, said on stderr rather than swallowed.
 * @param path where the file is; the deferral state entry when absent
 * @param repo the repository whose deferrals these are
 * @param io reads and writes the file; a seam for a test
 * @param io.read reads the file's text
 * @param io.write writes the file's text
 */
export function fileDeferral(path?: string, repo: string = REPO, io: DeferralFileIo = deferralFileIo): Deferral {
  const store = deferralStore(() => path ?? stateEntryPath(DEFERRED_FILE), io);
  return {
    until: (number) => store.load()[`${repo}#${number}`] ?? null,
    hold: (number, untilMs) => store.hold(`${repo}#${number}`, untilMs),
  };
}

function deferralStore(where: () => string, io: DeferralFileIo): DeferralStore {
  let loaded: Record<string, number> | null = null;
  const load = (): Record<string, number> => loaded ?? (loaded = readDeferrals(() => io.read(where())));
  const hold = (key: string, untilMs: number): void => {
    const now = Date.now();
    loaded = { ...unexpired(load(), now), [key]: untilMs };
    keepDeferral(key, () => io.write(where(), `${JSON.stringify(loaded)}\n`));
  };
  return { load, hold };
}

function unexpired(held: Record<string, number>, now: number): Record<string, number> {
  return Object.fromEntries(Object.entries(held).filter(([, until]) => until > now));
}

function readDeferrals(read: () => string): Record<string, number> {
  try {
    const parsed = JSON.parse(read());
    return Object.fromEntries(Object.entries(parsed ?? {}).filter((entry): entry is [string, number] => Number.isFinite(entry[1])));
  } catch {
    return {};
  }
}

function keepDeferral(key: string, write: () => void): void {
  try {
    write();
  } catch (cause) {
    process.stderr.write(`unpark-satisfied: could not keep the deferral of ${key} (${cause instanceof Error ? cause.message.split("\n")[0] : cause}); it is asked again next tick\n`);
  }
}
