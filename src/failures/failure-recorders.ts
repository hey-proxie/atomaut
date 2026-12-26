// @ts-check
/**
 * This file stays apart from `work-gate.ts`: the gate writes files, and `org-retro.test.ts` treats any source that names a state file and writes anything as that file's writer, so the gate must not name `hand-fix-ledger`. This module writes through `failure-ledger.ts` and `messaging/ledger/audit.ts` and names no file itself but the audit's cursor.
 */
import { homedir } from "node:os";

import { CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, EMERGENCY_PRIORITY_NOT_HONOURED_KIND, EMERGENCY_PRIORITY_USED_KIND, FAILURE_LEDGER_FILE, mainRedEpisodesPath, readMainRedReadings, recordFailures } from "./failure-ledger.ts";
import type { ChairmanLabelsOptions, EmergencyPriorityOptions, EmergencyPriorityResult, HonouredEmergencyEntry, IgnoredChairmanEntry, IgnoredEmergencyEntry, MessagingAuditOptions, RecordedEntry, TickFailuresOptions } from "./failure-recorders.types.ts";
import { recordHandReroutes } from "./hand-fix-ledger.ts";
import { auditMessaging } from "../messaging/ledger/audit.ts";
import { defaultLedgerPath } from "../messaging/ledger/state.ts";
import { unresolvedOwnerEvents } from "../pulls/pr-ownership.ts";

export { EMERGENCY_PRIORITY_NOT_HONOURED_KIND, EMERGENCY_PRIORITY_USED_KIND } from "./failure-ledger.ts";

/** Where the messaging audit's cursor (how many ledger lines it has read) lives, beside `failure-ledger`: each tick is a fresh process. */
export const MESSAGING_AUDIT_CURSOR_FILE = "messaging-audit-cursor";

const sayOnStderr = (line: string) => process.stderr.write(`${line}\n`);

/**
 * #730: A `priority:chairman` LABEL THE CHAIRMAN DID NOT ADD IS A LEDGER INCIDENT, recorded here by the gate and not typed by `ceo`. One line per `<repo>#<row>:<actor>`: the tick repeats
 * every few minutes, so `recordFailures` reads the ledger first and skips a ref it holds, and one incident is one line however many ticks see it. A history that names no actor is
 * `unknown`, never skipped. Each entry is written on its own so that the answer is its own: `recorded` is false only where THAT line could not be written, and the order to `ceo`
 * then asks for it by hand rather than say a line exists that does not. Never throws.
 * @param options the entries to record and where their lines go
 * @param options.ignored the entries whose chairman label nobody added, each with its actor or null
 * @param options.repo the repository the entries belong to
 * @param options.stateDir the directory that holds the failure ledger
 * @param options.now the time of this tick
 * @returns the entries as given, each with whether its line is in the ledger
 */
export function recordIgnoredChairmanLabels<T extends IgnoredChairmanEntry>({ ignored, repo, stateDir, now }: ChairmanLabelsOptions<T>): RecordedEntry<T>[] {
  const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
  return ignored.map((entry) => {
    const ref = `${repo}#${entry.number}:${entry.actor ?? "unknown"}`;
    const { refused } = recordFailures({ logPath, events: [{ classKey: CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND, ref }], now });
    return { ...entry, recorded: refused === null };
  });
}

/**
 * #5032: WHAT THE GATE RECORDS OF `priority:emergency`, under the two keys `failure-ledger.ts` names. A label with no setter or no open org-blocking incident behind it is one
 * `emergency-priority-not-honoured` line per row, actor and reason however many ticks see it. A label the gate HONOURED is one `emergency-priority-used` line per row and incident,
 * which is what the daily retro counts and what `fresh` reads, so the chairman is told once per use. Never throws: a line that could not be written comes back `recorded: false`.
 * @param options the entries and where their lines go
 * @param options.ignored the labels the gate did not honour, each with its actor and reason
 * @param options.honoured the labels the gate honoured, each with its incident
 * @param options.repo the repository the rows are in
 * @param options.stateDir the directory that holds the failure ledger
 * @param options.now the time of this tick
 */
export function recordEmergencyPriority<Ignored extends IgnoredEmergencyEntry, Honoured extends HonouredEmergencyEntry>({ ignored, honoured, repo, stateDir, now }: EmergencyPriorityOptions<Ignored, Honoured>): EmergencyPriorityResult<Ignored, Honoured> {
  const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
  const write = (classKey: string, ref: string) => recordFailures({ logPath, events: [{ classKey, ref }], now });
  return {
    ignored: ignored.map((entry) => ({ ...entry, recorded: write(EMERGENCY_PRIORITY_NOT_HONOURED_KIND, `${repo}#${entry.number}:${entry.actor ?? "unknown"}:${entry.why}`).refused === null })),
    honoured: honoured.map((entry) => {
      const { appended, refused } = write(EMERGENCY_PRIORITY_USED_KIND, `${repo}#${entry.number}:${entry.incident}`);
      return { ...entry, fresh: appended > 0, recorded: refused === null };
    }),
  };
}

/**
 * THE EVENTS OF THIS TICK THAT NEVER BECOME A CLOSED ROW, appended to `failure-ledger` beside `wake-deferral-log` -- a red `main`, a pull request nobody could be named the owner of,
 * and (once a day) the hand fixes. A recorder reports a refusal and never throws, so the ledger can only ever be missing an event, never stop a tick.
 *
 * LAST, THE MESSAGING AUDIT (#928, #4746): an announcement that asks the chairman something is a `messaging-audience-misuse` line. `home` is whose messaging ledger it reads (a host with
 * none reads as an empty one, so only the cursor is written), and `say` is where its count line and refusals go -- stderr with the other recorders', never stdout, which is the orders.
 * A RED `main` IS COUNTED ONCE PER STANDING RED, NOT ONCE PER RUN (agent-org#674): `readMainRedReadings` holds what is standing between ticks, in `failure-ledger-main-red`, so a green
 * reading of a repository (which carries no repository itself, hence `keyedTrunkReds`' `repo`) can end the right one. The standing reds are saved only after the ledger took its lines.
 * @param options what this tick read and where its lines go
 * @param options.trunkRed the reading of the main branch of the home repository
 * @param options.keyedTrunkReds the readings of other repositories' main branches, each with its repo
 * @param options.prs the pull requests whose owners are checked
 * @param options.stateDir the directory that holds the failure ledger
 * @param options.now the time of this tick
 * @param options.ownerOf looks up the owner of a pull request, for `unresolvedOwnerEvents`
 * @param options.homeRepo the name of the home repository
 * @param options.home the home directory whose messaging ledger the audit reads
 * @param options.say receives the audit's count line and refusals
 */
export function recordTickFailures({ trunkRed, keyedTrunkReds, prs, stateDir, now, ownerOf, homeRepo, home = homedir(), say = sayOnStderr }: TickFailuresOptions): void {
  const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
  const trunk = readMainRedReadings({ episodesPath: mainRedEpisodesPath(logPath), readings: [{ repo: homeRepo, red: trunkRed }, ...keyedTrunkReds] });
  const written = recordFailures({ logPath, events: [...trunk.events, ...unresolvedOwnerEvents(prs, ownerOf, { homeRepo: homeRepo })], now });
  if (written.refused === null) trunk.commit();
  recordHandReroutes({ logPath, markerPath: `${logPath}-hand-read`, now });
  runMessagingAudit({ home, logPath, stateDir, now, say });
}

function runMessagingAudit({ home, logPath, stateDir, now, say }: MessagingAuditOptions): void {
  try {
    auditMessaging({ ledgerPath: defaultLedgerPath(home), failureLogPath: logPath, cursorPath: `${stateDir}/${MESSAGING_AUDIT_CURSOR_FILE}`, now, report: say, print: say });
  } catch (error) {
    say(`messaging audit: recorder failed: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}`);
  }
}
