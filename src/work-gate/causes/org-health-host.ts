import { poolDiagnosis, refusalPoolLine } from "../../gh/api-pool.ts";
import { graphqlPoolProbe } from "../../ticket-port/graphql-pool-probe.ts";
import { diskHeadroom, MIN_FREE_FRACTION } from "../../host/disk-headroom.ts";
import { openRowState, stalledOrder, workingClaims } from "../orders.ts";

const BYTES_PER_GIB = 1_073_741_824;

/**
 * The detector's whole tick: read `/` and `/tmp`, say on stderr what is low, return the incident order.
 *
 * Never throws, because a detector that can crash the gate stops every order behind it. A mount that cannot be read is said on stderr and is neither reported low nor counted healthy: `statfs` failing is not the disk being full, and silence about it would read as a clean bill.
 *
 * The stderr line is written before `wake` runs, because a full disk breaks `wake`'s own writes before any delivery. The journal it lands in is on the same filesystem, so this does not depend on the org's writes but is not proven to survive an exhausted disk.
 * @param options the disk read and the stderr log, both defaulted
 * @param options.read reads the mounts and returns the low ones and the unreadable ones
 * @param options.log where each line goes; stderr by default
 */
export function diskHeadroomTick({ read = diskHeadroom, log = (line) => process.stderr.write(line) }: { read?: typeof diskHeadroom; log?: (line: string) => void; } = {}) {
  try {
    return reportDiskHeadroom({ read, log });
  } catch (err) {
    log(`disk-headroom: could not run (${String((err as any)?.message ?? err).split("\n")[0]}) -- no order this tick.\n`);
    return [];
  }
}

function reportDiskHeadroom({ read, log }: { read: typeof diskHeadroom; log: (line: string) => void; }) {
  const { low, unreadable } = read();
  for (const u of unreadable) {
    log(`disk-headroom: could not read ${u.mount} (${u.reason}) -- neither reported low nor counted healthy.\n`);
  }
  for (const f of low) log(`DISK LOW: ${describeLow(f)}\n`);
  return diskHeadroomOrders(low);
}

function describeLow(finding: import("../../host/disk-headroom.types.ts").LowFinding) {
  const amount = finding.resource === "bytes"
    ? `${(finding.free / BYTES_PER_GIB).toFixed(1)} GiB of ${(finding.total / BYTES_PER_GIB).toFixed(1)} GiB`
    : `${finding.free.toLocaleString("en-US")} of ${finding.total.toLocaleString("en-US")}`;
  return `${finding.mounts.join(" + ")}  FREE ${finding.resource.toUpperCase()}: ${amount} (${(finding.fraction * 100).toFixed(1)}%)`;
}

/**
 * The incident order to `ceo`, or none. `ceo` because a full disk is the one fault every session shares and no session owns, and the remedy (what to delete, whether to schedule the prune) is theirs to rule on.
 *
 * Judgment is keyed on which resource of which filesystem is low, and on nothing else, so a persisting condition is asked again on the judgment window and not on every tick, and a second resource going low is a new question that reaches `ceo` at once. The cost: 9% and 0% free are the same key, so a disk getting worse does not re-page inside the window; the stderr line is written every tick and does.
 * @param low the low findings from the read, one per resource of a filesystem
 */
export function diskHeadroomOrders(low: import("../../host/disk-headroom.types.ts").LowFinding[]): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  if (low.length === 0) return [];
  const key = low.map((f) => `${mountsLabel(f.mounts)}:${f.resource}`).sort().join(".");
  return [{
    session: "ceo",
    cause: "disk-headroom-low",
    subject: "disk-headroom",
    discriminator: key,
    prompt: diskHeadroomPrompt(low),
    causeKey: `ceo/disk-headroom-low/${key}`,
  }];
}

const DISK_HEADROOM_ADVICE = "BYTES AND INODES ARE JUDGED SEPARATELY, and `df -h` shows only bytes. A filesystem can run out of "
  + "INODES with bytes to spare, and every session then fails with ENOSPC. Read both: "
  + "`df -h / /tmp` and `df -i / /tmp`.\n"
  + "What has filled it before: `/tmp/rv-*` review clones, `/tmp/claude-1000` session scratchpads, "
  + "`~/repos/wt-*` worktrees (each with a `node_modules`), and npm caches. `node "
  + "packages/agent-org/src/prune-tmp.ts` classifies `/tmp` and removes NOTHING without `--apply`, and "
  + "`--apply` waits for a named list one cycle first (#2243). `pnpm run worktrees:prune` is the worktree half.\n"
  + "The same reading is written on the tick's stderr before `wake` runs (`journalctl --user -u "
  + "a11ign-work-tick.service | grep 'DISK LOW'`), though that journal sits on this same filesystem.";

function diskHeadroomPrompt(low: import("../../host/disk-headroom.types.ts").LowFinding[]): string {
  return `DISK HEADROOM IS LOW on this host (a resource is low below ${MIN_FREE_FRACTION * 100}% free):\n`
    + low.map((f) => `  ${describeLow(f)}`).join("\n") + "\n"
    + DISK_HEADROOM_ADVICE;
}

/**
 * `/` and `/tmp` -> `root+tmp`: a mount as a word a causeKey can carry. `/` is `root`, any other loses its leading
 * slash and turns the rest into `-`.
 * @param mounts the mount points of one low finding
 */
function mountsLabel(mounts: string[]) {
  return mounts.map((m) => (m === "/" ? "root" : m.replace(/^\//, "").replaceAll("/", "-"))).join("+");
}

/**
 * The dead man's switch, wired: asked ONLY when everything else said nothing. It is kept apart from `main` because it is about what the gate did NOT find.
 *
 * A drain withholds it, because during a transfer window the org is supposed to be idle, and a switch that fires then is one people learn to ignore.
 *
 * It takes the rows the caller already read rather than reading them again, and must be handed the un-coalesced result: a refused read and an empty tracker are different states, and only one of them is honest silence.
 *
 * A refusal says so on stderr, because `stalledOrder` returns nothing for both `null` and `0`, so a silent tick that could not ask would look exactly like one that asked and found a finished org.
 * @param options the tick's state and the stderr log
 * @param options.orders the orders this tick has found; any one means the org is not stalled
 * @param options.drain whether a transfer window is open
 * @param options.performed how many actions this tick performed; any is activity, so the switch stays quiet, or a tick could mark a draft ready and then announce the org stalled
 * @param options.openRows the open rows this tick read, or `null` when that read was refused; a refusal must not become a zero count, which would silence the switch on an API hiccup
 * @param options.agents herdr's listing of agent sessions, the one this tick read; a claimed row with a working session is not counted, and `null` or absent counts every row
 * @param options.log where a line goes; stderr by default
 */
export function deadMansSwitch({ orders, drain, performed = 0, openRows, agents = null,
  log = (line) => process.stderr.write(line) }: {
        orders: unknown[]; drain: boolean; performed?: number; openRows: any[] | null;
        agents?: { label: string; status: string; }[] | null; log?: (line: string) => void;
    }) {
  if (drain || orders.length > 0 || performed > 0) return [];
  const state = openRowState(openRows);
  if (state === null) reportCannotAsk(log);
  const leftOut = state === null ? 0 : workingClaims(openRows, agents).length;
  const stalled = stalledOrder({ orders, openRows: state === null ? null : state.reachable - leftOut, waiting: state?.waiting, leftOut });
  return stalled ? [stalled] : [];
}

function reportCannotAsk(log: (line: string) => void): void {
  log("CANNOT ASK whether the org is stalled: the open-rows read was refused this tick. "
    + "This silence is NOT a quiet queue, and the dead man's switch did NOT examine anything.\n");
}

/**
 * The refusal, with the three facts that tell a dead pool from a quiet queue: which account was refused, which pool, and when it comes back.
 *
 * It runs only when both lanes have already refused, and `poolDiagnosis` spends a single probe whatever it finds, so a healthy tick makes exactly the reads `GH_READS` names.
 *
 * A dead pool bought only the reset, not the login, because no one call buys both. `identity.login` fills in when the probe names no account, which is precisely the dead-pool case; a live pool's own response wins, per `accountPhrase` in `api-pool.ts`.
 * @param options the runner and the declared account
 * @param options.run runs `gh` with the given arguments and returns its output
 * @param options.identity the account the gate is routed to, read from disk by the caller; required rather than defaulted, because a default would read this host's own files in a test
 */
export function cannotAskReport({ run, identity }: { run: (args: string[]) => string; identity: import("../../gh/gh-identity.types.ts").DeclaredAccount; }): string {
  const diagnosis = poolDiagnosis({ run, probe: graphqlPoolProbe() });
  return "CANNOT ASK: neither the pull-request list nor the Ready rows could be read. "
    + "Nothing was examined -- this is NOT a quiet queue, and no session has been woken.\n"
    + `${refusalPoolLine({ ...diagnosis, login: diagnosis.login ?? identity.login })}\n`;
}
