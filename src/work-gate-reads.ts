/**
 * Split out of `src/work-gate.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: closingsWhenRowsCleared, hostDriftOrders, rowsWithOpenPr, stripClosedClaims. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { declaredClosedRows } from "./row-claim/file-overlap-rule.ts";
import { holdersOf } from "./pr-hold-state.ts";
import { stripClaimLabelsVia } from "./claim-label-strip.ts";
import { HOST_DRIFT_SESSION } from "./work-gate/causes/org-health-host-drift.ts";
import { defaultRun, repoNow } from "./work-gate/reads/read-memo-and-exit.ts";
import { readRecentlyClosed, unclaimedClearings } from "./work-gate/causes/rows-blocker-cleared.ts";
import {
  closedClaimDebris, closedClaimLabelsWhenListed,
} from "./work-gate/causes/rows-claims-closed.ts";
import { anyBlockerClearingCandidate } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { labelsOf } from "./work-gate/vocabulary.ts";

/**
 * THE HOST WENT STALE ON A MERGE AND NOTHING IN THIS ORG FOUND OUT -- #2174.
 *
 * The shipped units are COPIES, not symlinks (`host-units.ts` says so in its own header and explains
 * why), so every merge touching `packages/agent-org/host/` makes the agent host stale the instant it
 * lands and changes nothing on the host. The only instrument that can see it is `pnpm run host:check`,
 * and until this cause NOTHING CALLED IT -- one file in `packages/agent-org/src` and the whole of
 * `.github/workflows` mentioned the drift reader, and that file was the one defining it.
 *
 * THREE INSTANCES IN 24 HOURS, and the third had a consequence. #2003's comment-only diff to
 * `a11ign-work-tick.service` left the host stale overnight, found only because somebody ran `host:check`
 * by hand. #2144 (#1998) merged 2026-09-23T14:04:06Z changing the board unit's `ExecStart`; eight hours
 * later the service manager still loaded the pre-#1998 program, and it would have dispatched the 06:10Z
 * board edition from 31 lines of untracked bash whose entire deliverable was that it stop being that
 * (#2173). A merge that changes nothing on the host is, from inside this org, indistinguishable from a
 * merge that worked.
 *
 * THE GATE IS ALREADY STANDING IN THE RIGHT PLACE, which is the whole reason this is cheap.
 * `a11ign-work-tick.service` runs on the agent host every two minutes with `pnpm run primary:update` as
 * its `ExecStartPre`, so the tick reads a checkout at most one tick behind `main` FROM the one machine
 * that can also read `~/.config/systemd/user`. Both sides of the comparison are already under its hand.
 * It spends NO API pool -- a `readdir`, some `readFileSync` and one `systemctl` spawn per shipped timer,
 * never a `gh` call -- so it does not touch the two-call budget the gate's whole design rests on.
 * MEASURED on this host, `hostUnitDrift({})` five runs: 78.0, 77.5, 83.3, 85.1, 81.5 ms, mean 81.1 ms.
 * At 720 ticks a day that is 58 seconds of CPU a day, against the 2.07s the same unit's `primary:update`
 * already costs per tick when there is nothing to do -- about 4% of a step the tick already pays for.
 * Not material, so nothing is short-circuited; measured first, which is what constraint 5 asked.
 *
 * DETECT AND WAKE, NEVER AUTO-INSTALL -- ruled on the row so review does not re-litigate it, and the
 * shipped code holds it: this function returns ORDERS and calls nothing. The tick COULD run
 * `host:install` itself and must not, because `hostUnitsInstall`'s removal loop deletes every installed
 * `a11ign-*` unit the tree does not ship, and this org has twice been one command away from losing a live
 * one -- the board dispatch pair (#1993) and the `worktrees:prune` pair (#2002), both hand-installed,
 * both offered for deletion by the remedy, both caught by a PERSON reading the output. A unit the tree
 * has not shipped YET is a normal state, not an error, and no automatic actor can tell it from a
 * retirement.
 *
 * KEYED ON THE DRIFT SET, NOT A COUNT AND NOT A CLOCK -- `fleetBatchOrders`'s rule, for its reason. The
 * key names every drifting unit AND its problem, sorted, so a second unit joining is a new question that
 * reaches the owner, a unit whose problem CHANGES (`NOT INSTALLED` becoming `STALE`) is a new question
 * too, and a host stale in exactly the same way on the next tick mints the identical key and the ledger
 * drops it. A count would collide two different drift sets of the same size, which is #1799's finding.
 *
 * AN ACTION CAUSE, so it is deliberately OUT of `JUDGMENT_CAUSES` and keeps `wake.ts`'s twenty-minute
 * expiry. It names a thing to DO -- read these findings, then run the remedy -- and if the wake does not
 * stick, nothing happens and nobody notices, which is the defect the expiry exists for (#1433, #1435 sat
 * Ready overnight behind a spent causeKey).
 *
 * A SET OF ONLY `manualFix` FINDINGS EMITS NOTHING, AND IS NOT DELIVERED TO ANYONE ELSE INSTEAD (#3703). The order's whole
 * remedy is `host:install`, and a `manualFix` finding is one `host:install` writes no line of (a person's `gh` login, #3643; a
 * dotfile; a Codex trust grant). Offered anyway, it is declined by `orchestrator` on every tick -- correctly -- and the same
 * `unit:problem` key is re-offered (the row measured 6 deliveries), then 30 consecutive ticks of a STUCK line
 * that cannot be escalated, because its subject is `host-units` and not a row. THREE WAYS OUT WERE WEIGHED. A wait on the file
 * it reads needs a new cause and a new ledger rule for one population. Routing it to `ceo` re-offers it to a session that also
 * cannot run anything, under the same expiry. Dropping it from THIS order deletes code and loses nothing the detector holds:
 * `host:check` still reports every `manualFix` finding, which is the detector this row does not touch. WHAT IS LOST, STATED
 * RATHER THAN HIDDEN: a NEW manual-only finding no longer wakes anybody on its own; org-health does not read host drift, so
 * `host:check` is its only reader. A set holding even ONE finding `host:install` can clear is unchanged -- same key, same
 * prompt, the manual findings still listed with their "NOT fixed by the remedy" line -- and once the remedy has run and only the
 * manual ones remain, the order ends by itself.
 *
 * A `UNIT FAILED` FINDING IS LISTED AND IS NO PART OF THE KEY (HEY-35). It comes and goes with each run of the unit, so a key it moved would deliver the other findings again every time it did.
 *
 * `[]` AND `null` BOTH EMIT NOTHING, AND THEY ARE NOT THE SAME CLAIM. `hostUnitDrift` returns `[]` for a
 * clean host AND for a machine with no user systemd manager -- CI, a reviewer's laptop, a container --
 * and `null` here is a read that THREW. All three are silence, because none of them is a stale host; but
 * reading "not asked" as "all correct" is this repository's most-repeated defect, so `driftReport` keeps
 * the two apart in the CLI's output and the tests below assert the three separately rather than once.
 *
 *
 *        `host:check --json`'s findings.
 *        `null`/omitted is "not asked or refused" and emits nothing -- a caller that cannot read the
 *        host must never produce a false all-clear and must never invent a false alarm either.
 */
export function hostDriftOrders(drift: { unit: string; problem: string; detail: string; manualFix?: boolean; }[] | null | undefined): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const findings = Array.isArray(drift) ? drift : [];
  if (findings.length === 0) return [];
  if (findings.every((f) => f.manualFix)) return []; // #3703: nothing the order's remedy can clear; see the header
  const key = findings.filter((f) => f.problem !== "UNIT FAILED").map((f) => `${f.unit}:${f.problem}`).sort().join(".");
  return [{
    session: HOST_DRIFT_SESSION,
    cause: "host-units-stale",
    subject: "host-units",
    discriminator: key,
    prompt: `The agent host has drifted from the tree: ${findings.length} finding(s).\n`
      + `${findings.map((f) => `  ${f.unit}: ${f.problem}\n    ${f.detail}`).join("\n")}\n`
      + "THIS IS A DETECTOR, NOT AN INSTALLER. The tick deliberately does not run the remedy: "
      + "`host:install` DELETES every installed `a11ign-*` unit the tree does not ship, and a unit the "
      + "tree has not shipped yet is a normal state no automatic actor can tell from a retirement. "
      + "Twice this org was one command away from deleting a live timer (#1993, #2002) and a person "
      + "reading the output is what stopped it both times.\n"
      + "SO READ BEFORE YOU RUN. Confirm no finding above is a live orphan -- a second reading that does "
      + "NOT go through the same reader, such as a diff of the installed `a11ign-*` set against "
      + "`packages/agent-org/host/` -- and say on the row what it said, whichever way it went. If that "
      + "reading disagrees with this one, STOP and report rather than running the remedy.\n"
      + "Then `pnpm run host:install`, and post whether any `REMOVED` line appeared: not one is expected, "
      + "and a `REMOVED` line is a finding rather than a step. `pnpm run host:check` answers it in the "
      + "same minute -- `hostUnitsInstall` runs `daemon-reload` itself, so nothing waits for the next "
      + "firing.\n"
      + "A STALE UNIT IS NOT A COSMETIC DIFF. The unit files are copies, so a merged edit reaches this "
      + "host only when somebody reinstalls -- and until then every property this repository can read "
      + "about that unit is a property of a file that is not the one running.",
    causeKey: `${HOST_DRIFT_SESSION}/host-units-stale/${key}`,
  }];
}

/**
 * #2161: the rows an open pull request DECLARES it closes -- the holders who have demonstrably acted.
 * `declaredClosedRows` is the parser B4 and B7 already share, so "this PR is the row's own work" means
 * one thing in all three places, and `Closes: none` and a malformed body both read as `[]` and so screen
 * nothing. It reads `prs` and not `comparablePrFiles`: that filter drops a PR whose file list is
 * truncated, which is right for an overlap comparison and would here silently withdraw the screen for
 * the largest pull requests -- the ones most likely to be a row's whole build.
 * #2493: a pull request carrying a `hold:` label does not count -- see the body.
 */
export function rowsWithOpenPr(openPrs: any[] | null | undefined): (row: any) => boolean {
  // #2493: A HELD PR IS NOT AN ACT, IT IS A DECLARED WAIT. `hold:` is the owner saying "do not merge me yet", and the
  // wait behind it is a `blockedBy` edge (#2400 section 2) -- so the holder of a held PR is exactly who must hear
  // that the last edge closed. Counting it as "resumed" silenced the one wake the ruling relies on: #2376's owner
  // had an open PR naming #2359 and would never have been told #2399 merged.
  // agent-org#1162: a reference is read against the tracker the ROW is in, not the primary one. `Closes a11ign/agent-org#806` closes
  // another tracker's row #806, and a bare `#806` is that row only when the pull request is in the same repository.
  const open = (openPrs ?? []).filter((pr) => holdersOf(labelsOf(pr)).length === 0);
  return (row) => open.some((pr) => declaredClosedRows(pr?.body, { prRepo: pr?.repo, trackerRepo: row.repoKey ? row.repo : undefined })
    .includes(Number(row.number)));
}

/**
 * The closing times `blockerClearedOrders` and `unclaimedBlockerClearedOrders` back off on, read ONLY when
 * some row -- claimed or not -- has a cleared blocker to ask about (#2286, widened by #2741). `openRows`
 * is already in hand, so the condition costs no call, and a quiet tracker pays nothing
 * (`GH_READS.conditionalOnClearedRows`). `null` when there is nothing to ask about OR the read was
 * refused -- in both cases the caller's fallback is the unstaged first ask.
 */
export function closingsWhenRowsCleared(openRows: any[], run: (args: string[]) => string = defaultRun) {
  return (unclaimedClearings(openRows).length > 0 || anyBlockerClearingCandidate(openRows))
    ? readRecentlyClosed(run) : null;
}

/**
 * #3883: THE ACT, and the only place the gate takes a label off a CLOSED row. The close path strips only a close it drives itself (`close-rows-for-merged-pr.ts`, and its sweep over
 * MERGED pull requests), so a row closed by hand, as not planned, or by a `Closes` GitHub resolved with another actor kept `in-progress` for ever and the pile refilled (#3866 stripped
 * 244 of 270 once). The decision a hand close cannot make -- is the holder listed -- is made here, where herdr's listing is already in hand, and the strip is the close path's own
 * (`stripClaimLabelsVia`), so the two cannot disagree on which labels go.
 *
 * SAID ON STDERR, NEVER STDOUT: stdout is the orders, one JSON line each. A row KEPT because its holder is listed is NAMED (it stays until that seat releases it), and an unread
 * read or an unasked one is said as such and never as "no debris". A refused edit is said and the tick goes on: the next tick asks again.
 *
 *
 * @returns how many rows had their labels taken off
 */
export function stripClosedClaims(asked: ReturnType<typeof closedClaimLabelsWhenListed>, { gh = defaultRun, say = (line) => process.stderr.write(`${line}\n`), repo = repoNow(), nowMs = Date.now() }: { gh?: (args: string[]) => unknown; say?: (line: string) => void; repo?: string; nowMs?: number; } = {}): number {
  if (asked === null) { say("GATE: closed rows' claim labels were NOT read this tick: herdr's listing was missing or incomplete, so no holder can be called unlisted."); return 0; }
  for (const unread of asked.unread) say(`GATE: the closed rows of ${unread} still carrying a claim label were NOT read this tick (the read was refused) -- none of its was stripped.`);
  if (asked.rows === null) return 0;
  const { strip, kept } = closedClaimDebris(asked.rows, asked.agents, nowMs);
  for (const { number, holders, repo: at } of kept) say(`GATE: closed ${at === undefined ? "" : `${at}`}#${number} keeps its claim labels: ${holders.join(", ")} is listed by herdr, and releases it.`);
  const results = strip.map(({ number, labels, repo: at }) => stripClaimLabelsVia(number, labels, at ?? repo, { gh, say, logPrefix: "GATE" }));
  return results.filter((result) => result === "stripped").length;
}
