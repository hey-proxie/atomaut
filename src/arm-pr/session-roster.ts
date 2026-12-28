import { readFileSync } from "node:fs";

import { HOME_CHECKOUT, homeProjectDeclaration, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { roleBriefPath } from "../project/project-roles.ts";
import type { DeclaredKeysReader, FamilyMember, SessionRoster, SpareFamily } from "./session-roster.types.ts";

/**
 * Pure: given the `session:*` labels of every row this PR closes (one label-array per row, in
 * `closedRowNumbers` order), which labels should the PR carry? A row that carries none contributes
 * nothing -- an absent claim on the row must not become an invented one on the PR (#725's own ruling:
 * a row with no session label is unclaimed whoever filed it).
 * @param {string[][]} rowLabelLists
 * @returns {string[]}
 *
 * #1000/#913, #1453: THE SESSIONS THAT EXIST, READ FROM the project's own declared roles directory (#2621, child
 * 3e of #69: `.agent-org/roles/sessions.json` -- `ceo`'s file, never typed here.
 *
 * Four `session:*` labels are RETIRED BY DESCRIPTION rather than deleted -- `dispatcher`, `worker-audit`,
 * `worker-contracts`, `worker-config` -- because deleting one strips it from the merged PRs that carry it as
 * attribution, which `attributionFor` (`claim-provenance.ts`) reads. A record of the past is never renamed. So the
 * labels that exist are not the live set, and neither is `.agent-org/roles/README.md`'s roster, which records every role this
 * org has had.
 *
 * #1453: THIS WAS A LITERAL, AND IT PREDATED THE THIRD ENGINEER. `worker-tooling` started at 19:13Z, and every PR whose
 * row carried `session:worker-tooling` armed with a RED `arm` check: "session:worker-tooling is not a session this
 * repository knows". The list now lives in one file with an owner, and `arm-pr.test.ts` pins that these two exports
 * EQUAL the file's and that this file declares no session-name array.
 *
 * A label is refused when its session is absent from `live`; `retired` only chooses the sentence the refusal uses
 * (#1020).
 *
 * #1951: `live` LISTS ROLES, AND A NAME HERE IS A ROUTING ADDRESS RATHER THAN A PROCESS HANDLE. Each entry used to
 * carry a `workspace` naming a herdr pane; nothing read it, so the roster lied whenever a pane moved, and it is gone.
 * The pane a session currently holds is herdr's answer at runtime (the caller asks for the workspace list and matches
 * by LABEL), never this file's to remember -- which is why the type below names `name` and nothing else.
 */
const SESSIONS = (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? { live: [], retired: [] }
  : JSON.parse(readFileSync(roleBriefPath("sessions.json").absolute, "utf8"))) as SessionRoster;
/** The `live` entries that are ONE ADDRESS each -- a family entry (#2403) is a rule for many, listed in {@link SPARE_FAMILIES}. */
export const LIVE_SESSIONS = SESSIONS.live.filter((s) => s.family === undefined).map((s) => s.name);

/**
 * #2403: A SPARE FAMILY IS A FACT ABOUT A ROLE, NOT A LONGER LIST. `{ prefix: "worker-", from: 4 }` says every `worker-<n>` for n from 4 is an instance of the entry's role, so the allocator can name `worker-9` and `worker-10` without a committed edit for each. Read from the same file as the names, so no reader types one.
 */
export const SPARE_FAMILIES: SpareFamily[] = SESSIONS.live.flatMap((s) => (s.family === undefined ? [] : [s.family]));

/** Retired 2026-09-10 by the Org Reset (#913), kept as labels because merged PRs carry them. Read from the same file. */
export const RETIRED_SESSIONS = SESSIONS.retired.map((s) => s.name);

/**
 * Pure: is this name a session that exists -- a listed address, or a member of a spare family? THE ONE QUESTION
 * every reader of a `session:<name>` label asks (the arm live check, the unknown-label check, `laneReason`,
 * `pr-open`'s owner label), so that they cannot disagree about whether `worker-9` exists.
 * @param name the name to check, as a `session:` label names it
 * @param live the listed addresses
 * @param families the spare families
 */
export function isLiveSession(name: string, live: readonly string[] = LIVE_SESSIONS, families: readonly SpareFamily[] = SPARE_FAMILIES): boolean {
  return live.includes(name) || familyMember(name, families) !== null;
}

/**
 * Pure: the repository key and ROW number a spare-family address carries, or `null` when it is not a member (#4685). A name is
 * `<prefix><n>` for the first tracker (key `""`, byte for byte what the family has always named) and `<prefix><key>-<n>` for another
 * tracker's row (`worker-agent-org-481`, decision 2's grammar, the one `row-claim`'s `claimNames` writes), so `worker-481` and
 * `worker-agent-org-481` are two seats for two different rows.
 *
 * The key is read FROM THE RIGHT, as `reviewerInstance` reads it: a key never ends in `-<digits>` (`project-config.ts` refuses one where
 * a key enters), so a name cannot parse two ways. The family's `from` floors the FIRST tracker's numbers only, because it exists to keep
 * the roster's standing seats (`worker-1` to `worker-3`) out of the family, and a keyed name collides with none of them.
 * @param name the address to read
 * @param families the spare families the address may belong to
 * @param keys the keys of the trackers the project declares
 */
export function familyMember(name: string, families: readonly SpareFamily[] = SPARE_FAMILIES, keys: DeclaredKeysReader = declaredTrackerKeys): FamilyMember | null {
  for (const family of families) {
    const member = memberOfFamily(name, family, keys);
    if (member !== null) return member;
  }
  return null;
}

/**
 * The keys of the SECOND-and-later trackers the project declares, which are the only keys a keyed seat can carry. A name whose key is
 * declared nowhere (`worker-capture-2407`) is no member of the family: it is not a seat for any row, and a `session:` label spelling it is
 * a typo `unknownSessionLabels` must go on reporting (#4685).
 */
function declaredTrackerKeys(): readonly string[] {
  return homeProjectDeclaration().tracker.map((tracker) => tracker.key).filter((key) => key !== "");
}

function memberOfFamily(name: string, { prefix, from }: SpareFamily, keys: DeclaredKeysReader): FamilyMember | null {
  const found = name.startsWith(prefix) ? /^(?:([a-z0-9-]+)-)?([1-9]\d*)$/.exec(name.slice(prefix.length)) : null;
  if (found === null) return null;
  const key = found[1] ?? "";
  const seatNumber = Number(found[2]);
  const isMalformed = !Number.isSafeInteger(seatNumber) || (key === "" && seatNumber < from) || /-\d+$/.test(key);
  if (isMalformed) return null;
  if (key !== "" && !keys().includes(key)) return null;
  return { key, number: seatNumber };
}
