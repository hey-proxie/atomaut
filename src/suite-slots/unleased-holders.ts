// @ts-check
/**
 * The holders of the host's suite slots that have no lease (HEY-546), which `atomaut budget` names: the board can give such a run no more cores than it has.
 *
 * A HOLDER HAS A LEASE when its process was started inside a `budget run` that is still alive, which `ATOMAUT_BUDGET_RUN` in `/proc/<pid>/environ` says. It is read on the caller's machine, so it is said while the board
 * is away too. A process that cannot be read is said to be unread: a guess would accuse a run that has a lease.
 */
import { join } from "node:path";
import { RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { holdersIn, SLOT_COUNT, startTimeOf, textOf } from "./suite-slot-record.ts";
import type { Holder } from "./suite-slot-record.types.ts";
import { span } from "./suite-slot-wait-report.ts";
import type { UnleasedHolder } from "./unleased-holders.types.ts";

/** Each holder of a slot in `directory` that has no lease, or whose process under `procDirectory` cannot be read, at the time `now`. */
export function unleasedHoldersIn(directory: string, now: number, procDirectory = "/proc"): UnleasedHolder[] {
  return holdersIn(directory, SLOT_COUNT).flatMap((holder) => unleasedHolder(holder, now, procDirectory));
}

/** The holder of `slot`, labelled `label`, whose process `pid` under `procDirectory` took it at `since`, as one with no lease at `now`, or as unread; nothing for one that has a lease. */
export function unleasedHolder({ slot, pid, since, label }: Holder, now: number, procDirectory: string): UnleasedHolder[] {
  const found = { slot, label, heldMs: since === null ? null : now - since };
  const environ = pid === null ? "" : textOf(join(procDirectory, String(pid), "environ"));
  if (environ === "") return [{ ...found, isUnread: true }];
  return isInLiveBudgetRun(environ, procDirectory) ? [] : [found];
}

/** Whether `environ`, the text of a `/proc/<pid>/environ`, names a `budget run` whose process is alive under `procDirectory`. */
function isInLiveBudgetRun(environ: string, procDirectory: string): boolean {
  const marker = environ.split("\0").find((entry) => entry.startsWith(`${RUN_ENV}=`));
  if (marker === undefined) return false;
  const pid = Number(marker.slice(RUN_ENV.length + 1).split(":", 1)[0]);
  return startTimeOf(pid, procDirectory) !== null;
}

/** The line `atomaut budget` prints for the holder of `slot` with no lease: its `label`, the `heldMs` it has held it, or that `isUnread` leaves the lease unknown. PURE. */
export function unleasedHolderWords({ slot, label, heldMs, isUnread }: UnleasedHolder): string {
  const holder = `suite slot ${slot}: ${label || "no record of by whom"}`;
  if (isUnread === true) return `${holder}: whether it has a lease cannot be read from here`;
  const held = heldMs === null ? "holds it" : `has held it for ${span(heldMs)}`;
  return `${holder} ${held} with no lease, so it gets no more cores`;
}
