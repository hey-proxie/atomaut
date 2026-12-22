/**
 * Split out of `src/host-units/host-drift-findings-and-notes.ts` so every part stays within 500 lines (max-lines burndown, module 25 declarations).,Moved: Finding, HUMAN_LOGIN_ON_HOST, InstalledCopyState, OrphanOrigin, SHORT_SHA_LENGTH, STILL_RUNNING, WORKERS_README, addedOnSomeRef, addingCommit, ask, codexTrustedProjects, defaultGit, installedFileNames, orphanFinding, orphanOrigin, orphanedUnits, readToolVersionAgreement, remedy, retiredFinding, retiredHere, supersededFinding, supersededHostScripts, uncovered, unknownOriginFinding, unmergedRefFinding. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { agreement, memoFile, readFacts } from "../lib/tool-version-agreement.ts";
import { homeHostConfig, stateEntryPath } from "../host-config.ts";
import type { Repair } from "../plugins/manifest.ts";
import {
  INSTALLED_DIR, PLUGIN_HOST_DIR, REPO_ROOT, SHIPPED_DIR, binDirectory, shippedHostScripts,
  shippedScriptDir, shippedUnitNames, textOf, type HostConfig, type ShippedDeps, unitPrefix,
} from "./shipped-unit-texts-and-declarations.ts";

/** The problem a login for a person in `~/.config/gh` is reported under (#3643). */
export const HUMAN_LOGIN_ON_HOST = "HUMAN LOGIN ON THE HOST";

/**
 * THE PATHS A CODEX CONFIG TRUSTS, read from `[projects."<path>"]` tables whose `trust_level` is `"trusted"` (#3702). A line scan and not
 * a TOML parser: the tool has none, and the only shape Codex writes for a project is that table header. A path in another spelling
 * (an inline table, a dotted key) is simply not found, which reads as untrusted and is the safe way to be wrong.
 * @param text @returns {Set<string>}
 */
export function codexTrustedProjects(text: string): Set<string> {
  const trusted = new Set<string>();
  let current = null;
  for (const line of text.split("\n")) {
    const header = /^\s*\[(.*)\]\s*(?:#.*)?$/.exec(line);
    if (header !== null) {
      const project = /^projects\.(?:"([^"]*)"|'([^']*)')$/.exec(header[1].trim());
      current = project === null ? null : (project[1] ?? project[2]);
    } else if (current !== null && /^\s*trust_level\s*=\s*(?:"trusted"|'trusted')\s*(?:#.*)?$/.test(line)) {
      trusted.add(current);
    }
  }
  return trusted;
}

export type Finding = {unit: string, problem: string, detail: string, revertsIdentity?: boolean, runnerVersions?: boolean, manualFix?: boolean, hostProgram?: boolean, seatAbsent?: boolean, removesUnit?: boolean, noProjectUnits?: boolean, unitsUnreadable?: boolean, shippedOnRef?: string, supersededScript?: string, missingProgram?: string, installedCopy?: InstalledCopyState, repair?: Repair};

/**
 * HOW THE INSTALLED UNIT STANDS AGAINST THE REPOSITORY, carried on a `missingProgram` finding as the MEASURED FACT rather than as an assumption baked into its prose. It decides both the sentence the finding prints and whether `uncovered` says the shared remedy cannot fix it.
 */
export type InstalledCopyState = "current" | "stale" | "unshipped";

/**
 * `systemctl` answers on stdout AND exits non-zero for the interesting answers -- `is-active` exits 3 for
 * `inactive`, `is-enabled` exits 1 for `disabled`. Reading only the exit code loses the word, and letting
 * the throw escape would turn "this timer is off", the finding, into a crash.
 * @param systemctl @param {string} verb @param {string} unit
 * @returns the word systemd used, or null when systemd could not be asked at all
 */
export function ask(systemctl: (args: string[]) => string, verb: string, unit: string): string | null {
  try {
    return systemctl([verb, unit]).trim() || null;
  } catch (error) {
    const out = String((error as { stdout?: unknown })?.stdout ?? "").trim();
    return out === "" ? null : out;
  }
}

/**
 * UNITS THE HOST STILL RUNS THAT THIS REPOSITORY NO LONGER SHIPS -- the inverse of every other check
 * here, and the one that was missing on the day it mattered.
 *
 * MEASURED 2026-09-22. #1941 retired `a11ign-fleet-gated-nightly.{service,timer}`: the 01:00 batch
 * became `work-gate.ts`'s `fleet-batch-due` cause, and the unit files were DELETED from
 * `packages/agent-org/host/` precisely so `host:install` could not put the clock back beside the gate
 * cause. The PR merged. And the timer was still installed, still `enabled`, still `active`, and still
 * scheduled for 01:00 the next morning:
 *
 *     Wed 2026-09-23 01:00:00 UTC   a11ign-fleet-gated-nightly.timer
 *
 * **Deleting a unit from the repository does not remove it from the host.** So the org was one night
 * away from dispatching the same fleet batch twice, from two mechanisms at two cadences -- the exact
 * outcome the deletion was written to prevent.
 *
 * AND `host:check` SAID EVERYTHING WAS FINE, because every check it had asked "is what we ship
 * installed?" and none asked "is what is installed still ours?". It printed
 * "every shipped unit is installed, current and running" over a live orphan. It was caught by hand, by
 * going to look -- which is the one way of finding things this file exists to replace.
 *
 * SCOPED TO THIS ORG'S OWN PREFIX. The host runs units nobody here wrote (`launchpadlib-cache-clean`,
 * anything the distribution ships), and reporting those would be both wrong and the fastest possible
 * route to somebody ignoring this command. Only `a11ign-*` is ours to have an opinion about.
 *
 * `readDir` RATHER THAN `read`, and the name is load-bearing: `hostUnitDrift` hands ONE deps bag to
 * `unitState` (whose `read` is `readFileSync`) and to this (whose read is `readdirSync`). Sharing the
 * name makes the bag's type unsatisfiable -- tsc's own words, "Type 'utf8' has no properties in common".
 * NOT SHIPPED HAS TWO CAUSES AND ONLY ONE OF THEM IS RETIREMENT (#1993). Until this row the check had
 * ONE BIT -- "installed and not in the tree" -- and spelled it *NO LONGER SHIPPED*, which is an
 * inference about the past and not something the bit can carry. On 2026-09-22 it printed that over
 * `a11ign-board-report.{service,timer}`, hand-installed on 2026-09-18 and never committed: the LIVE
 * daily board dispatch, firing at 07:10 every morning. The remedy it named deletes them, and nothing
 * would have reported the loss except an edition that never arrived. `git log --diff-filter=D` is what
 * separates the two, so the report says which it found rather than assuming the safe-looking one.
 * @param [deps]
 * @returns
 */
export function orphanedUnits(deps: ShippedDeps & {
    shippedDir?: string; installedDir?: string; readDir?: typeof readdirSync;
    git?: (args: string[]) => string;
} = {}): Finding[] {
  const { shippedDir = SHIPPED_DIR, installedDir = INSTALLED_DIR, readDir = readdirSync, git = defaultGit } = deps;
  const shipped = new Set(shippedUnitNames(deps));
  return installedFileNames(installedDir, readDir)
    .filter((n) => n.startsWith(unitPrefix(deps)))
    .filter((n) => n.endsWith(".service") || n.endsWith(".timer"))
    .filter((n) => !shipped.has(n))
    .sort()
    .map((unit) => orphanFinding(unit, orphanOrigin(unit, { shippedDir, git })));
}

function installedFileNames(installedDir: string, readDir: typeof readdirSync): string[] {
  try {
    return readDir(installedDir).map(String);
  } catch {
    // NO DIRECTORY IS NOT AN EMPTY DIRECTORY, but for this question they coincide: nothing is installed,
    // so nothing is orphaned. The missing-unit half of the check already reports the absence.
    return [];
  }
}

/**
 * A HAND-PLACED COPY OF A SCRIPT THIS REPOSITORY NOW SHIPS -- #1998.
 *
 * THE UNITS ARE COPIED AND THE SCRIPTS ARE NOT, and that asymmetry is a decision rather than an
 * oversight. systemd will not read a unit out of the tree, so `~/.config/systemd/user` holds a copy and
 * `unitState`'s CURRENT question exists to report its drift. Nothing makes that demand of a program:
 * `a11ign-board-report.service` runs `packages/agent-org/host/board-report-dispatch.sh` where it sits,
 * exactly as `a11ign-work-tick.service` runs `work-tick.ts` where it sits. So there is no CURRENT
 * question to ask about a script -- there is only one copy, and a merged edit is live at the next
 * firing rather than at the next `host:install`, which is #1858's whole finding pointing the other way.
 *
 * WHAT THAT LEAVES, AND IT IS THIS CHECK. The copy at `~/.local/bin/board-report-dispatch.sh` that the
 * unit used to start is still on disk, inert, with nothing pointing at it and nothing watching it. A
 * reader who finds it will reasonably believe it is what runs; an editor of it will change nothing and
 * be told nothing. So the answer to "can `host:check` tell whether the installed script matches the
 * shipped one" is yes, and it also says the more useful thing: that there should not be an installed
 * one at all.
 *
 * NOT REMOVED BY THE REMEDY, deliberately. `host:install` deletes orphaned UNITS because this
 * repository owns `~/.config/systemd/user`'s `a11ign-*`; it owns nothing in `~/.local/bin`, which also
 * holds `gh`, `gh-real` and `herdr`. A remedy that reached in there would be this file's own
 * conservative doctrine pointed the wrong way, so the report says to read it and remove it by hand.
 * @param [deps]
 * @returns
 */
export function supersededHostScripts(deps: ShippedDeps & {
    shippedDir?: string; scriptDir?: string; readDir?: typeof readdirSync;
    read?: typeof readFileSync; exists?: typeof existsSync;
} = {}): Finding[] {
  const { shippedDir = SHIPPED_DIR, scriptDir = binDirectory(deps), readDir = readdirSync, read = readFileSync,
    exists = existsSync } = deps;
  return shippedHostScripts(shippedDir, { read: readDir })
    .filter((name) => exists(join(scriptDir, name)))
    .map((name) => supersededFinding(name, scriptDir,
      { same: textOf(join(shippedScriptDir(shippedDir, name), name), read) === textOf(join(scriptDir, name), read), shipped: shippedScriptDir(shippedDir, name) === PLUGIN_HOST_DIR ? "plugins/github/host" : "host" }));
}

/**
 * IDENTICAL AND DIVERGED ARE DIFFERENT FINDINGS, because only one of them can be removed without
 * reading it. An identical leftover is a second copy with no check on it; a diverged one means somebody
 * edited one of the two, and which one holds the change is a question this file cannot answer.
 * @param name @param {string} scriptDir @param {{ same: boolean, shipped: string }} where `shipped` is the tool's directory that holds the script @returns {Finding}
 */
function supersededFinding(name: string, scriptDir: string, { same, shipped }: { same: boolean; shipped: string; }): Finding {
  const path = `${scriptDir}/${name}`;
  return { unit: path, supersededScript: path,
    problem: same ? "SUPERSEDED COPY -- IDENTICAL FOR NOW" : "SUPERSEDED COPY -- ALREADY DIVERGED",
    detail: `packages/agent-org/${shipped}/${name} is the copy the unit starts; this one is left over from `
      + `before this repository shipped it, and nothing starts it. ${same
        ? "It matches the shipped file TODAY, which is the only day anything guarantees -- it is a "
        + "second copy with no check on it, and an edit to it would look like it was doing something."
        : "It ALREADY DIFFERS from the shipped file, so one of the two has been edited since. Read the "
        + "diff before removing it: the change may be one the shipped copy still needs."}` };
}

/**
 * What `~/workers/README.md` says. Generated here and not shipped as a file because the host is the only
 * place it is read, and the old text ("everything else uses the default (human) config") became the OPPOSITE
 * of the rule the day #1950 was ruled -- a description of a policy that must change when the policy does.
 */
export const WORKERS_README = `# workers — the a11ign-ai-workers GitHub identity for agent sessions

Owned by the repository (packages/agent-org/src/host-units.ts): \`pnpm run host:install\` writes this file and
\`pnpm run host:check\` reports it DIVERGED. Edit it there.

The \`gh\` wrapper is written only by \`writeGhWrapper\` (A11-84): it refuses a wrapper that names no App while host.json declares one, and a wrapper that would drop the Apps the installed copy names. \`pnpm run host:install --allow-no-apps\` is the one way past that, for a host that really dropped its Apps. \`doctor\` and the instance's start-up say when the installed wrapper is not the one host.json declares.

- \`gh/\` — GH_CONFIG_DIR for the machine account \`a11ign-ai-workers\` (device-flow login; token lives only in gh/hosts.yml, mode 600).
- \`~/leads/\` — the same for \`a11ign-ai-leads\` (write, not admin; its own GraphQL pool). \`~/leads/workspaces.txt\` lists the herdr workspace ids that use it (w6 ceo, w2 product-manager, w5 orchestrator).
- The routing is \`~/.local/bin/gh\` (shipped as packages/agent-org/host/gh, a wrapper over \`gh-real\`): an explicit GH_CONFIG_DIR always wins; an agent workspace (HERDR_WORKSPACE_ID set) routes to \`~/leads/gh\` when it is on that list and here otherwise; an agent workspace whose config is missing REFUSES; NO agent acts as the human account. A call with neither a workspace id nor GH_CONFIG_DIR is REFUSED too (#3642), so a shell outside a workspace must export GH_CONFIG_DIR first.
- \`git push\` goes through the same wrapper: the global gitconfig's credential helper is \`!~/.local/bin/gh auth git-credential\`, and \`host:check\` reports it when it is not.
- \`~/workers/workspaces.txt\`, if it is still there, is the retired allow-list and nothing reads it any more.
`;

/**
 * #3533: WHICH `agent-org` RELEASE EVERY RUNNER RUNS, read from the machine: the tool checkout, each worktree's resolved copy and the last `ci.yml` run, against the newest release tag of the
 * tool's remote. `null` is a host that declares no tool (nothing to compare). It is NOT part of `--json`: that is the gate's instrument and the org-health tick reads the same comparison itself
 * (`readToolAgreement`), so a finding here would wake a session twice for one fact. Both call `lib/tool-version-agreement.ts`, so the two print one reading.
 * @param [deps] @returns {{ now: number, result: ReturnType<typeof agreement> } | null}
 * @param deps.host the HostConfig
 * @param deps.now the number
 * @param deps.facts the ReturnType
 */
export function readToolVersionAgreement({ host = homeHostConfig(), now = Date.now(), facts }: { host?: HostConfig; now?: number; facts?: ReturnType<typeof readFacts>; } = {}): { now: number; result: ReturnType<typeof agreement>; } | null {
  if (host.tool === undefined) return null;
  const memo = memoFile(stateEntryPath("tool-version-ci-logs.json", { host }));
  return { now, result: agreement(facts ?? readFacts({ tool: host.tool, home: host.home, primary: host.primary, projects: host.projects }, { now, memo })) };
}

export type OrphanOrigin = { state: "retired" | "never" | "unreadable" } | { state: "unmerged", sha: string };

/**
 * WHERE DID THIS ORPHAN COME FROM? FOUR ANSWERS, AND THE THIRD IS WHY #2013 WAS FILED.
 *
 * `retiredHere` answers one question exactly -- did a commit in THIS history delete the unit file -- and
 * `orphanFinding` used to render its single `false` as *"NO COMMIT HERE EVER SHIPPED IT"*: a claim about
 * ADDITION read off a query about DELETION. `false` is true of three different worlds, and only two of
 * them had a case. The missing one is a unit shipped on a ref this checkout has not merged -- the state
 * every host-unit row passes through between installing a unit and merging the PR that ships it, #1858's
 * and #1993's included. Measured 2026-09-22 from the primary checkout: `host:check` called
 * `a11ign-worktree-prune.service` a hand-installed mystery while `git log --all` in the same tree, seconds
 * later, named the commit shipping it.
 *
 * THE ORDER IS LOAD-BEARING, NOT INCIDENTAL. Every RETIRED unit was also ADDED by some commit, and that
 * commit is still reachable from `--all` after the deletion -- so asking the addition question first would
 * relabel every retirement as pending. Verified against this repository's own history:
 * `a11ign-fleet-gated-nightly.timer` answers BOTH (added by 8dacbc254, deleted by b65b874a8). Deletion is
 * the later fact about a file that was added, so deletion decides.
 *
 * `null` FROM `retiredHere` STILL SHORT-CIRCUITS. A history that cannot say "never" cannot say "not
 * anywhere either", and asking `--all` on it would turn an honest UNKNOWN into a confident NEVER.
 * @param unit the string
 * @param [deps]
 * @param deps.shippedDir the string
 * @param deps.git the function
 * @returns
 */
export function orphanOrigin(unit: string, { shippedDir = SHIPPED_DIR, git = defaultGit }: { shippedDir?: string; git?: (args: string[]) => string; } = {}): OrphanOrigin {
  const retired = retiredHere(unit, { shippedDir, git });
  if (retired === true) return { state: "retired" };
  if (retired === null) return { state: "unreadable" };
  const sha = addedOnSomeRef(unit, { shippedDir, git });
  if (sha === null) return { state: "unreadable" };
  return sha === "" ? { state: "never" } : { state: "unmerged", sha };
}

/**
 * DID ANY REF'S HISTORY ADD THIS UNIT FILE? The adding commit's sha, `""` for no ref, `null` unanswerable.
 *
 * `--all` AND NOT THE DEFAULT `HEAD`, which is the entire point: the unit is absent from the checked-out
 * tree by the time this is asked, so HEAD is the one history guaranteed not to hold the answer. `--all`
 * spans every ref this checkout has, remote-tracking branches included, so a pushed and unmerged branch
 * answers here.
 *
 * `""` IS BOUNDED BY WHAT THIS CHECKOUT FETCHED, exactly as `retiredHere`'s is (#1993). The shallow guard
 * catches the depth-bounded case; it cannot catch a clone that fetched `main` alone, where no ref carries
 * the branch and the honest answer is still only "not in what I can see". That is why the `never` finding
 * keeps telling the reader to go and read the unit rather than to delete it.
 *
 * `--diff-filter=A` AND NOT A BARE `log`, so a commit that merely TOUCHED the path cannot answer a
 * question about the file coming into existence -- the same substitution one level down that this whole
 * function exists to undo.
 * @param unit the string
 * @param [deps]
 * @param deps.shippedDir the string
 * @param deps.git the function
 * @returns
 */
export function addedOnSomeRef(unit: string, { shippedDir = SHIPPED_DIR, git = defaultGit }: { shippedDir?: string; git?: (args: string[]) => string; } = {}): string | null {
  try {
    return addingCommit(join(shippedDir, unit), git);
  } catch {
    return null;
  }
}

function addingCommit(path: string, git: (args: string[]) => string): string | null {
  const sha = git(["log", "--all", "--diff-filter=A", "--format=%H", "-1", "--", path]).trim();
  if (sha !== "") return sha;
  return git(["rev-parse", "--is-shallow-repository"]).trim() === "true" ? null : "";
}

/**
 * DID A COMMIT HERE EVER DELETE THIS UNIT FILE? `true` retired, `false` never ours, `null` unanswerable.
 *
 * THREE VALUES AND NOT TWO, because a `git` that cannot answer (no history, a stub path in a test, a
 * checkout without the pack) would otherwise fall into whichever of the two branches the `catch` picked
 * -- and if it picked `retired` the check would recommend deleting a live unit for a second reason.
 * @param unit the string
 * @param [deps]
 * @param deps.shippedDir the string
 * @param deps.git THREE VALUES AND NOT TWO, because a `git` that cannot answer (no history, a stub path in a test, a checkout without the pack) would otherwise fall into whichever of the two branches the `catch` picked -- and if it picked `retired` the check would recommend deleting a live unit for a second reason.
 * @returns
 */
export function retiredHere(unit: string, { shippedDir = SHIPPED_DIR, git = defaultGit }: { shippedDir?: string; git?: (args: string[]) => string; } = {}): boolean | null {
  try {
    if (git(["log", "--diff-filter=D", "--format=%H", "-1", "--", join(shippedDir, unit)]).trim() !== "") {
      return true;
    }
    // A SHALLOW CHECKOUT CANNOT SAY "NEVER", and it answers the question as if it could.
    //
    // MEASURED 2026-09-22 in CI, on the first run of this code: `reusable-acceptance.yml` checks out at
    // the default depth ON PURPOSE ("NO `fetch-depth: 0` HERE, DELIBERATELY -- this job never runs `git
    // diff`"), so `--diff-filter=D` saw no commits at all and reported `a11ign-fleet-gated-nightly.timer`
    // -- deleted by #1941, which this function answers `true` for on a full clone -- as NEVER SHIPPED.
    // An empty log means "no deletion IN WHAT I CAN SEE", and how much that is was chosen by whoever
    // cloned, not by this question. So the absence is only evidence when the history is whole.
    return git(["rev-parse", "--is-shallow-repository"]).trim() === "true" ? null : false;
  } catch {
    return null;
  }
}

/** Long enough to be unambiguous in a repository this size, short enough to read in a one-line problem. */
const SHORT_SHA_LENGTH = 12;

/**
 * THE ONE FACT EVERY ORPHAN FINDING MUST CARRY, whichever of the four it is: the reader's misconception
 * is that deleting the file stopped the schedule, and it is the same misconception in all four.
 */
const STILL_RUNNING = "A unit file is not a schedule: removing one from the repository does not "
  + "uninstall it, so this is still running on whatever schedule it had -- and if something replaced "
  + "it, both are now firing.";

/** ONE ORIGIN, ONE FINDING -- the four states and nothing else.
 * @param unit the unit file the orphan finding is about
 * @param origin @returns {Finding} */
function orphanFinding(unit: string, origin: OrphanOrigin): Finding {
  if (origin.state === "retired") return retiredFinding(unit);
  if (origin.state === "unmerged") return unmergedRefFinding(unit, origin.sha);
  return unknownOriginFinding(unit, { never: origin.state === "never" });
}

/**
 * THE ONE ORPHAN WHOSE REMEDY IS THE PLAIN REMEDY. A commit here deleted the unit file, so removing it
 * from the host is what somebody already decided -- and this is the branch that must stay off both
 * do-not-run lists, or the warning fires on every report and therefore on none.
 * @param unit @returns {Finding}
 */
function retiredFinding(unit: string): Finding {
  return { unit, problem: "ORPHANED -- RETIRED HERE",
    detail: `installed on this host and NO LONGER SHIPPED by this repository: a commit deleted its `
      + `unit file, so retiring it was the intent. ${STILL_RUNNING} \`pnpm run host:install\` removes it.` };
}

/**
 * SHIPPED, JUST NOT HERE YET -- AND THE REMEDY IS THE OPPOSITE ONE (#2013).
 *
 * The other two "not in this tree" findings send the reader to read the unit and its journal and decide
 * whether it is dead, because the repository has nothing to say about it. Here the repository has a
 * COMMIT to say about it, so that instruction would be a waste of an hour ending at a pull request that
 * was already open. `host:install` is still the wrong command -- it copies this tree over the host, and
 * the unit is not in THIS tree, so it would delete a unit whose own PR is in flight -- but it is wrong
 * for a reason with an expiry date, and the finding says which.
 * @param unit @param {string} sha @returns {Finding}
 */
function unmergedRefFinding(unit: string, sha: string): Finding {
  const short = sha.slice(0, SHORT_SHA_LENGTH);
  return { unit, shippedOnRef: short,
    problem: `ORPHANED -- SHIPPED ON AN UNMERGED REF ${short}`,
    detail: `installed on this host and NOT in THIS checkout's tree -- but commit ${short} ADDS its unit `
      + "file on a ref this checkout has not merged, so this is not a hand-installed mystery: it is "
      + `about to be ours. ${STILL_RUNNING} DO NOT reach for \`pnpm run host:install\` yet: that command `
      + "copies this tree over the host, and the unit is not in this tree, so it would DELETE a unit "
      + `whose own pull request is open. \`git branch -a --contains ${short}\` names the ref carrying it; `
      + "merge that and THEN run `pnpm run host:install`. The remedy here is to MERGE, not to read a "
      + "journal and work out whether it is dead (#2013)." };
}

/**
 * THE TWO ORPHANS THIS REPOSITORY CAN SAY NOTHING ABOUT -- no ref adds the file, or the history could not
 * be read at all. Since #2013 the `never` half is EARNED rather than inferred: it is the answer to
 * `git log --all --diff-filter=A`, an addition question, where it used to be read off a deletion one.
 * @param unit @param {boolean} never @returns {Finding}
 */
function unknownOriginFinding(unit: string, { never }: { never: boolean; }): Finding {
  return { unit, removesUnit: true,
    problem: never ? "ORPHANED -- NEVER SHIPPED HERE" : "ORPHANED -- HISTORY UNREADABLE",
    detail: `installed on this host and NOT SHIPPED by this repository -- and ${never
      ? "NO COMMIT ON ANY REF HERE EVER SHIPPED IT, so it was installed by hand and this tree has never "
        + "been able to see what it does"
      : "this checkout's history could not be read, so whether it was ever ours is UNKNOWN"}. `
      + `${STILL_RUNNING} DO NOT reach for \`pnpm run host:install\`: that command DELETES it, and a unit `
      + "the repository never had is exactly the kind that is still doing something nobody here knows "
      + "about (#1993 -- this is how the live daily board dispatch came to be offered for deletion). "
      + "Read the unit and its journal first; then either ship it under packages/agent-org/host/ or "
      + "confirm it is dead." };
}

/**
 * `git`, ASKED ABOUT THIS REPOSITORY AND NOT THE CALLER'S. `sandboxGitEnv()` drops every inherited
 * `GIT_*`, because `git` exports `GIT_DIR` into every hook environment -- and `host:check` is exactly
 * the kind of command a hook or a merge worktree runs, where an inherited `GIT_DIR` would answer the
 * "was this unit ever shipped?" question about a different repository entirely.
 */
export const defaultGit = (args: string[]) =>
  execFileSync("git", ["-C", REPO_ROOT, ...args], { encoding: "utf8", env: sandboxGitEnv() });

/**
 * THE REMEDY IS SHARED, AND THAT IS THE TRAP (#1974).
 *
 * Every finding here names one command, which is what makes the report actionable -- and it means a
 * session clearing two harmless ORPHANED units runs the same `host:install` that reverts an identity on
 * a third. The trap is not that the remedy is wrong for the orphans; it is right for them. It is that
 * nothing in between says the command is no longer safe to run blind.
 *
 * So the warning goes on the REMEDY LINE, not only on the finding, because the reader who gets hurt is
 * the one who scrolled past the finding that was not theirs.
 *
 * WHICH IS WHY #2013's THIRD STATE NEEDED A THIRD PARAGRAPH RATHER THAN A SEAT ON `removesUnit`. Both
 * flags mean "this command would delete a unit", and a unit shipped on an unmerged ref genuinely would
 * be deleted -- but the SENTENCE `removesUnit` prints is *"this repository has no record of ever shipping
 * it"*, which is the exact overstatement the row is about, printed in the one place the careless reader
 * does read. Sharing the flag would have moved the wrong claim rather than fixed it.
 * @param drift @returns {string}
 */
export function remedy(drift: Finding[]): string {
  // An unreadable directory's contents are unknown, so no install is named as the fix: `host:install` acts on exactly those contents.
  const unreadable = drift.filter((d) => d.unitsUnreadable);
  if (unreadable.length > 0) {
    return `${uncovered(drift)}  No remedy is named: ${unreadable.map((d) => d.unit).join(", ")} cannot be read, so `
      + "`host:install` cannot be judged safe. Make it readable, then run `pnpm run host:check` again.\n";
  }
  const line = `${uncovered(drift)}  Remedy for all of them: pnpm run host:install\n`;
  const reverts = drift.filter((d) => d.revertsIdentity);
  const removes = drift.filter((d) => d.removesUnit);
  const pending = drift.filter((d) => d.shippedOnRef);
  const emptied = drift.filter((d) => d.noProjectUnits);
  const isUnchanged = reverts.length === 0 && removes.length === 0 && pending.length === 0 && emptied.length === 0;
  if (isUnchanged) return line;
  return "  !! DO NOT RUN THE REMEDY YET -- it would change this host in a way nothing here would\n"
    + "     report afterwards.\n"
    + reverts.map((d) => `     ${d.unit} is installed with a \`GH_CONFIG_DIR\` the repository does not `
      + "ship,\n     and `host:install` copies the repository over the host. Land that line in\n"
      + "     packages/agent-org/host/ first.\n").join("")
    + (emptied.length === 0 ? "" : "     the project's units directory holds none of its units, so `host:install` would\n"
      + "     REMOVE every installed unit it does not ship (each listed as ORPHAN). Settle which\n"
      + "     checkout this host serves (ATOMAUT_HOST) first.\n")
    + removes.map((d) => `     ${d.unit} would be DELETED, and this repository has no record of ever\n`
      + "     shipping it -- so nothing here knows what stops when it goes. Read it and its journal\n"
      + "     first, then ship it under packages/agent-org/host/ or confirm it is dead.\n").join("")
    + pending.map((d) => `     ${d.unit} would be DELETED, and commit ${d.shippedOnRef} ships it on a ref\n`
      + "     this checkout has not merged -- so the remedy would undo work that is already done.\n"
      + "     Merge that ref first; this command is then the right one.\n").join("")
    + "     Once the lines above are settled this command is safe and fixes everything above.\n"
    + line;
}

/**
 * THE FINDINGS THE SHARED REMEDY DOES NOT FIX, said BEFORE the line that offers it (#1998).
 *
 * Every other finding here ends at `pnpm run host:install`, which is what makes the report actionable --
 * and a reader who has been told that four times will read it the fifth time too. A superseded script
 * survives the remedy untouched, so the report has to say so in the same place the remedy is offered
 * rather than only in a `detail` line the reader already scrolled past.
 * @param drift @returns {string}
 */
function uncovered(drift: Finding[]): string {
  return drift.filter((finding) => finding.runnerVersions)
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it reports which \`atomaut\` release each runner runs, and\n`
      + "     `host:install` moves none of them. The finding names the runners and what moves each kind.\n").join("")
    + drift.filter((finding) => finding.supersededScript)
    .map((finding) => `  !! ${finding.supersededScript} is NOT fixed by the remedy below. This repository owns the\n`
      + "     a11ign-* units in ~/.config/systemd/user and nothing in ~/.local/bin, which also holds\n"
      + "     `gh`, `gh-real` and `herdr` -- so read it against packages/agent-org/host/ and `rm` it\n"
      + "     by hand.\n").join("")
    // #2174: THE SECOND FAULT THE SHARED REMEDY CANNOT TOUCH, and it is worse than the first because the
    // remedy LOOKS like it should work. `host:install` copies the unit; this unit is already correct, so
    // re-running it changes nothing and the reader is left believing it did.
    //
    // `installedCopy === "current"` AND NOT MERELY `missingProgram`, found in review of #2184: on a unit
    // that is STALE the remedy overwrites the very text this path was read off, so printing "not fixed
    // by the remedy" there would talk a reader out of the one command that might fix it. The finding's
    // own sentence says the opposite in that case, and these two must not disagree.
    // #2332: THE THIRD, and the only one that is a person's file. `host:install` owns three files on this
    // host and none of them is the global gitconfig, so a diverged credential helper survives the remedy.
    + drift.filter((finding) => finding.manualFix)
      .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a person's dotfile and\n`
        + "     `host:install` writes no line of it. Change it by hand, as the finding says.\n").join("")
    // #2896: A PROGRAM, NOT A FILE THIS REPOSITORY OWNS. `host:install` writes units and the identity files and installs no program.
    // #3539: A SEAT IS STARTED BY THE WORK TICK, NOT BY A UNIT FILE, so `host:install` has nothing to copy for it.
    + drift.filter((finding) => finding.seatAbsent)
      .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a process, and \`host:install\` starts none.\n`
        + "     The work tick starts it; read that tick's `SEAT NOT STARTED` line if it stays absent.\n").join("")
    + drift.filter((finding) => finding.hostProgram)
      .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a program the host must have, and\n`
        + "     `host:install` installs none. Install it as the finding says.\n").join("")
    + drift.filter((finding) => finding.missingProgram && finding.installedCopy === "current")
      .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below either -- it is already identical to\n`
        + `     the repository. The file it starts, ${finding.missingProgram}, is what is missing, and\n`
        + "     re-installing an already-correct unit will not create it. Update the checkout its\n"
        + "     `WorkingDirectory=` names, or fix the path in the unit and ship that.\n").join("");
}
