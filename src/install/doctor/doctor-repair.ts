// @ts-check
/** The runner of the doctor's repairs: which row's fix runs, which is held back, and the line said of each. */
import type { Repair, RepairResult } from "../../plugins/manifest/doctor.types.ts";
import type { RepairableRow, RepairAttempt, RepairOptions, Runnable } from "./doctor-repair.types.ts";
import { messageOf } from "./doctor-repair/repair-makers.ts";

/**
 * A row that the runner looks at: one that failed, or one that warns.
 * @param row the row, with whether its check passed and whether it warns
 */
export const isFixNeeded = (row: Pick<RepairableRow, "ok" | "warning">): boolean => !row.ok || row.warning === true;

/**
 * Runs, one at a time and in the rows' order, the repair of every row that failed or warns, and answers one line for each row it looked at. A row whose repair names an escalation item is said as left for a person;
 * one held back here (the update's own repair inside the update, a restart while a run is live, the start of a service that is not running, inside the update) is said with why. Two rows with the same repair run it once,
 * and THE FIRST ROW THAT CARRIES A FIX DECIDES IT: the machine's service rows, which read the service's state, come before the plugins' sections, whose rows carry the same start without knowing that state. NEVER THROWS: a repair that fails is its line.
 * The caller diagnoses again to see what is left.
 * @param rows every row the doctor answered, in order
 * @param options who runs the repairs, whether this is a dry run, and whether a run is live
 */
export async function repairAll(rows: readonly RepairableRow[], options: RepairOptions): Promise<string[]> {
  const lines: string[] = [];
  const decided = new Map<string, string | null>();
  let live: boolean | undefined;
  const asked: RepairOptions = { ...options, runsLive: () => (live ??= options.runsLive()) };
  for (const row of rows) {
    const line = await repairLine(row, decided, asked);
    if (line !== null) lines.push(line);
  }
  return lines;
}

/**
 * The line for `row`, or null when it has none: `decided` holds why each fix before it was held back, and `options` say who is running them.
 * @param row the row to answer for
 * @param decided why each fix before it was held back, or null when it ran
 * @param options who is running the repairs
 */
function repairLine(row: RepairableRow, decided: Map<string, string | null>, options: RepairOptions): string | Promise<string> | null {
  const { repair } = row;
  if (repair === undefined || !isFixNeeded(row)) return null;
  const held = whyHeld(repair, decided, options);
  if (held !== null) {
    decided.set(repair.says, held);
    return `${held}: ${row.name}: ${repair.says}`;
  }
  if (repair.item !== undefined || decided.has(repair.says)) return null;
  decided.set(repair.says, null);
  return options.dryRun ? previewed(row.name, repair) : attempted(row.name, repair);
}

/**
 * Why `repair` is held back, or null when it is not: what was decided of the same fix before, else what {@link heldBack} says.
 * @param repair the repair to judge
 * @param decided why each fix before it was held back, or null when it ran
 * @param options who is running the repairs
 */
function whyHeld(repair: Repair, decided: ReadonlyMap<string, string | null>, options: RepairOptions): string | null {
  const before = decided.get(repair.says);
  return before === undefined ? heldBack(repair, options) : before;
}

/**
 * Runs `repair` and answers its line; a repair that throws is a failed line.
 * @param name the row's name
 */
async function attempted(name: string, repair: Runnable): Promise<string> {
  const result = await settled(() => repair.run());
  return result.ok ? `repaired ${name}: ${result.line}` : `could not repair ${name}: ${result.line}`;
}

/**
 * What `--dry-run` says of `repair`: its preview when it has one, else what it says it does. Nothing is changed.
 * @param name the row's name
 */
async function previewed(name: string, repair: Runnable): Promise<string> {
  const { preview } = repair;
  if (preview === undefined) return `would repair ${name}: ${repair.says}`;
  const result = await settled(() => preview());
  return `would repair ${name}: ${result.line}`;
}

/**
 * The result of an attempt, or the failure its error names.
 * @param attempt the attempt, which may throw
 */
async function settled(attempt: RepairAttempt): Promise<RepairResult> {
  try {
    return await attempt();
  } catch (error) {
    return { ok: false, line: messageOf(error) };
  }
}

/**
 * Why a repair is not run here, or null when it runs. The update runs none that creates something in a shared service (`Repair.creates`, HEY-8): `doctor --fix` and onboarding do.
 * A repair whose fix is a person's names its escalation item (`access`: a login or a secret; `frozen`: a pinned tool or the machine's setup), and is never run.
 * The update holds back a repair that restarts what live runs use while one is live, and a service that is not running, which may be a person's choice (the watchdog's upkeep leaves a stopped watchdog).
 * @param repair the repair to judge
 * @param options who is running the repairs, and whether a run is live
 * @param options.context `doctor` or `update`, who is running them
 * @param options.runsLive whether a run is live now
 */
function heldBack(repair: Repair, { context, runsLive }: RepairOptions): string | null {
  if (repair.item !== undefined) return `left for a person (${repair.item})`;
  if (context === "update" && repair.creates !== undefined) return "left for `atomaut doctor --fix`, since the update creates nothing a person has not asked for";
  if (context === "update" && repair.runs === "update") return "left to the update that is running now";
  if (context === "update" && repair.runs === "install") return "left to `atomaut doctor --fix`, since the update installs a plugin only once per release";
  if (repair.runs === "restart" && runsLive()) return "waits until no run is live, since it restarts what the live runs use";
  if (context === "update" && repair.runs === "start") return "left as it is by the update, since a service that is not running may be a person's choice (`atomaut stop`, an onboard opt-out); `atomaut doctor --fix` starts it";
  return null;
}
