/**
 * The CI budget's settings as the host file says them now (HEY-122): read once at the start of each sweep, so a change is in force without a restart.
 *
 * A restart is refused while any run is live, so a budget read once at the start could not be changed to lift a hold that misfires without stopping unrelated runs. A file that cannot be read or holds a bad value keeps the last good values,
 * the ones the board started with to begin with: a bad edit never turns the hold off.
 */
import { readFileSync } from "node:fs";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ciLimitsOf, hostFilePath, ticketsBlock } from "../settings/settings.ts";

/** The budget in weighted minutes (0 for none), and whether a run that works only in public repositories is held too. */
export type CiSettings = Readonly<{ budget: number; holdPublic: boolean }>;

/** The last values read whole, by pool. */
const lastGood = new WeakMap<PoolContext, CiSettings>();

/** The settings the host file of `ctx` says now, or the last good ones when it cannot say, with `say` told why. */
export function liveCiSettings(ctx: PoolContext, say: (problem: string) => void): CiSettings {
  const path = ctx.hostFile ?? hostFilePath();
  const read = attempt(() => ciSettingsOf(readFileSync(path, "utf8")));
  if (read.ok) {
    lastGood.set(ctx, read.value);
    return read.value;
  }
  say(`the host file ${path} was not read for the CI budget, so the last one stands: ${messageOf(read.error)}`);
  return lastGood.get(ctx) ?? { budget: ctx.settings.ciBudgetMinutes, holdPublic: ctx.settings.ciHoldPublic === true };
}

/** The CI settings `text`, a host file, holds. THROWS for a text that is not JSON, a `tickets` that is no object and a bad value, naming it. PURE. */
export function ciSettingsOf(text: string): CiSettings {
  const host: unknown = JSON.parse(text);
  if (!isObject(host) || !(host.tickets === undefined || isObject(host.tickets))) throw new Error("it holds no object, or its tickets is none");
  const { ciBudgetMinutes, ciHoldPublic } = ciLimitsOf(ticketsBlock(host));
  return { budget: ciBudgetMinutes, holdPublic: ciHoldPublic };
}

/** Whether `value` is a JSON object. */
function isObject(value: unknown): value is { tickets?: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
