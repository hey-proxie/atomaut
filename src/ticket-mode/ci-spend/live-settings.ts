/**
 * The CI budget's settings as the host file says them now (HEY-122): read once at the start of each sweep, so a change is in force without a restart.
 *
 * A restart is refused while any run is live, so a budget read once at the start could not be changed to lift a hold that misfires without stopping unrelated runs. A file that cannot be read or holds a bad value keeps the last good values,
 * the ones the board started with to begin with: a bad edit never turns the hold off.
 */
import { readFileSync } from "node:fs";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ciLimitsOf } from "../settings/run-limits.ts";
import { ticketsBlock } from "../settings/value-readers.ts";
import type { CiSettings } from "./index.types.ts";
import type { HostWithTickets, SaySettingsProblem } from "./live-settings.types.ts";

/** The last values read whole, by pool. */
const lastGood = new WeakMap<PoolContext, CiSettings>();

/** The settings the host file of `context` says now, or the last good ones when it cannot say, with `say` told why. */
export function liveCiSettings(context: PoolContext, say: SaySettingsProblem): CiSettings {
  const path = context.hostFile ?? hostFilePath();
  const read = attempt(() => ciSettingsOf(readFileSync(path, "utf8")));
  if (read.ok) {
    lastGood.set(context, read.value);
    return read.value;
  }
  say(`the host file ${path} was not read for the CI budget, so the last one stands: ${messageOf(read.error)}`);
  return lastGood.get(context) ?? { budget: context.settings.ciBudgetMinutes, holdPublic: context.settings.ciHoldPublic === true };
}

/** The CI settings `text`, a host file, holds. THROWS for a text that is not JSON, a `tickets` that is no object and a bad value, naming it. PURE. */
export function ciSettingsOf(text: string): CiSettings {
  const host: unknown = JSON.parse(text);
  if (!isObject(host) || !(host.tickets === undefined || isObject(host.tickets))) throw new Error("it holds no object, or its tickets is none");
  const { ciBudgetMinutes, ciHoldPublic } = ciLimitsOf(ticketsBlock(host));
  return { budget: ciBudgetMinutes, holdPublic: ciHoldPublic };
}

/** Whether `value` is a JSON object. */
function isObject(value: unknown): value is HostWithTickets {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
