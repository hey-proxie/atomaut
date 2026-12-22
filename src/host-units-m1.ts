/**
 * Split out of `src/host-units.ts` so every part stays within 500 lines (max-lines burndown, module 22 declarations).,Moved: KEPT_COPY, MISSING_PROGRAM_DETAIL, capitalised, declaredModelId, dropInTexts, hostInstallPending, hostVariableAsRun, installedCopyState, installedOrgUnits, missingForUnit, missingProgramFinding, missingUnitPrograms, modelEffortDrift, permissionModeDrift, projectUnitsLine, readRowLabels, resolvedAgainst, unclassifiedEntries, unclassifiedInLiveTree, unitWithoutHostVariable, workerInstance, workingDirectoryOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { LATEST } from "./lib/release-tag.ts";
import { installedToolLink, toolDir } from "./install/tool-versions.ts";
import { installPendingFindings } from "./update-tool.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { CLAUDE_EFFORTS, DECLARED_CLAUDE_MODELS, HAIKU_MODEL_ID } from "./worker-profile.ts";
import { REPO } from "./project-identity.ts";
import { homeHostConfig, readUnitsDeclaration } from "./host-config.ts";
import { rows } from "./plugins/rows.ts";
import {
  HOST_DATA_ENTRIES, HOST_ENV, INSTALLED_DIR, SHIPPED_DIR, TOOL_ENTRIES, execCommands, namesIn,
  packageScripts, programCandidates, shippedContext, shippedUnitText, textOf, type ShippedDeps,
  type UnitsDeclaration, unitPrefix,
} from "./host-units/shipped-unit-texts-and-declarations.ts";
import {
  type Finding, type InstalledCopyState,
} from "./host-units/host-drift-findings-and-notes.ts";

/** The name of a copy the install kept beside a file it replaced. */
const KEPT_COPY = /\.bak-[^/]*$/;

/** Where `ExecStart` resolved, said the same way in all three sentences. */
const resolvedAgainst = (path: string, dir: string) =>
  `the program it starts is not there: ${path}. \`ExecStart\` is resolved against this unit's own `
  + `\`WorkingDirectory=${dir}\``;

const MISSING_PROGRAM_DETAIL: Record<InstalledCopyState, (path: string, dir: string) => string> = {
  current: (path, dir) => `the unit is installed and matches the repository, and `
    + `${resolvedAgainst(path, dir)}, which is `
    + "a different tree from the one it was installed from -- so the unit text can be perfectly current "
    + "while the file it names is absent, renamed, or simply older than the merge. THE SHARED REMEDY "
    + "DOES NOT FIX THIS: re-installing copies the same correct unit again. Bring that checkout up to "
    + "date, or correct the path, and this clears.",
  // THE REMEDY MAY WELL FIX THIS ONE, and saying otherwise is what review caught. The installed text is
  // what the service manager runs, so the missing program is real NOW -- but it was read off text that
  // `host:install` is about to overwrite, and the repository's copy may name a program that is there.
  stale: (path, dir) => `${capitalised(resolvedAgainst(path, dir))}. This is read off the INSTALLED `
    + "text, which is what the service manager will run -- and that text ALSO differs from the "
    + "repository's, reported separately as STALE. So unlike a current unit, this one MAY be fixed by "
    + "the shared remedy: re-installing replaces this text with the repository's, which can name a "
    + "different program. Run the remedy, then read this again.",
  // An orphan has nothing to be stale against, so it gets neither sentence. `host:install` DELETES an
  // installed a11ign-* unit the repository does not ship, which `orphanedUnits` already says loudly.
  unshipped: (path, dir) => `${capitalised(resolvedAgainst(path, dir))}. This repository does not ship `
    + "this unit at all, so there is no repository copy for it to match or differ from -- that is "
    + "`orphanedUnits`'s finding, and the shared remedy would DELETE the unit rather than repair this "
    + "path. Settle what the unit is first; only then is a missing program a fault of ours.",
};

const capitalised = (sentence: string) => sentence.charAt(0).toUpperCase() + sentence.slice(1);

/**
 * The classification, asked of the LIVE trees, or of a fixture whose caller HANDS the project's declaration (`units`): a test's own
 * directory of stand-in units is not a place `TOOL_ENTRIES` has an opinion about unless it says whose partition to read it against.
 */
export function unclassifiedInLiveTree(deps: ShippedDeps & { units?: UnitsDeclaration; }) {
  return deps.shippedDir === undefined || deps.units !== undefined ? unclassifiedEntries(deps) : [];
}

/**
 * #2620: THE EIGHTEENTH ENTRY. Every file in the tool's host directory must be one the tool records (`TOOL_ENTRIES`), and every unit in
 * the project's directory one its declaration lists (`units.own`); a file that is neither is REFUSED, named, rather than adopted by
 * whichever glob it happens to match -- `shippedUnits` matches on a suffix, so a stray `.service` would otherwise be installed as the
 * tool's or the project's on nothing but its extension. `gh-leads-workspaces.txt` is refused too, saying where it went.
 * @param [deps]
 * @returns
 */
export function unclassifiedEntries(deps: ShippedDeps & { units?: UnitsDeclaration; } = {}): Finding[] {
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, units } = deps;
  const { projectDir } = shippedContext(deps);
  const tool = new Set(TOOL_ENTRIES);
  const own = new Set((units ?? readUnitsDeclaration()).own);
  const strays = namesIn(shippedDir, readDir).filter((name) => !tool.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: Object.hasOwn(HOST_DATA_ENTRIES, name)
      ? `${name} is host data now: it is \`${HOST_DATA_ENTRIES[name]}\` in host.json, and is rendered rather than shipped`
      : `${shippedDir} holds ${name}, which is not one of the tool's ${TOOL_ENTRIES.length} entries. Add it to TOOL_ENTRIES in `
        + "host-units.ts if it is the tool's, or move it to the project's `.agent-org/units/` and list it in `units.own`",
  }));
  const foreign = projectDir === null ? [] : namesIn(projectDir, readDir).filter((name) => !own.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: `${projectDir} holds ${name}, which the project's declaration does not list in \`units.own\`. List it there, or remove it`,
  }));
  return [...strays, ...foreign];
}

/**
 * #3039: A UNIT THAT WOULD START THE TOOL WITHOUT SAYING WHICH PROJECT IT SERVES. A unit whose `WorkingDirectory` is the declared `tool`
 * checkout runs the tool outside the monorepo layout, where `resolveHomeCheckout` REFUSES an unset `ATOMAUT_HOST` by name -- every tick
 * of it, from the first, as the 63 on 2026-10-02 were. `host:check` said only `STALE` of that unit and never asked "would this start?".
 * The question is asked of the unit AS IT WOULD RUN (`hostVariableAsRun`), and a unit whose working directory is anything else is not
 * this check's: the monorepo form resolves its project from the tree it sits in.
 * `tools` are the directories that count as the tool (`unitToolDirectories`): the installed `current` link is one, so a unit that runs the installed release is still covered (HEY-110).
 * @param unit @returns {Finding[]}
 * @param unit.unit the string
 * @param unit.text the string
 * @param unit.dropIns the list of string
 * @param unit.tools `tools` are the directories that count as the tool (`unitToolDirectories`): the installed `current` link is one, so a unit that runs the installed release is still covered (HEY-110).
 */
export function unitWithoutHostVariable({ unit, text, dropIns, tools }: { unit: string; text: string; dropIns: string[]; tools: string[]; }): Finding[] {
  const tool = workingDirectoryOf(text);
  if (tool === null || !tools.includes(tool)) return [];
  if (hostVariableAsRun([text, ...dropIns]) !== null) return [];
  return [{ unit, problem: `WOULD NOT START: ${HOST_ENV} IS UNSET`,
    detail: `${unit} runs from the tool (${tool}) with no ${HOST_ENV} in its Environment= lines or in ${unit}.d/*.conf, so the tool `
      + `refuses to resolve its project and exits on every start. Add Environment=${HOST_ENV}=<checkout>/.agent-org/host.json to the unit `
      + `(\`host:install\` renders it from host.json's \`tool\`) or to ${unit}.d/*.conf.` }];
}

/**
 * The value `ATOMAUT_HOST` has when a service manager starts the unit, or `null` when it has none: the unit's own `Environment=` lines
 * and then its drop-ins', IN ORDER, because that is the order systemd applies them. LAST WINS for a repeated variable, and a bare
 * `Environment=` RESETS the list, both systemd's rules and not ours. An EMPTY value is `null` too: `resolveHomeCheckout` reads empty as
 * unset, so a unit that starts the tool with `ATOMAUT_HOST=` starts it the way an unset one does.
 * @param texts the unit file, then each `<unit>.d/*.conf` in name order @returns {string | null}
 */
export function hostVariableAsRun(texts: string[]): string | null {
  let value: string | null = null;
  for (const line of texts.flatMap((text) => text.split("\n"))) {
    const set = /^\s*Environment=(.*)$/.exec(line);
    if (set === null) continue;
    if (set[1].trim() === "") value = null;
    [...set[1].matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].forEach(([, quoted, single, bare]) => {
      const assignment = quoted ?? single ?? bare;
      if (assignment.startsWith(`${HOST_ENV}=`)) value = assignment.slice(HOST_ENV.length + 1) || null;
    });
  }
  return value;
}

/**
 * THE DROP-INS A UNIT RUNS WITH, which the chairman's own hand fix lives in (`a11ign-work-tick.service.d/agent-org-host.conf`): a check that read
 * only the unit file would refuse the one host that works. An absent directory is no drop-ins; an unreadable one is not guessed at.
 * @param installedDir @param {string} unit @param {{ readDir: typeof readdirSync, read: typeof readFileSync }} deps @returns {string[]}
 */
export function dropInTexts(installedDir: string, unit: string, { readDir, read }: { readDir: typeof readdirSync; read: typeof readFileSync; }): string[] {
  const dir = join(installedDir, `${unit}.d`);
  let names: string[];
  try {
    names = (readDir(dir) as string[]).map(String);
  } catch {
    return [];
  }
  return names.filter((name) => name.endsWith(".conf")).sort().flatMap((name) => textOf(join(dir, name), read) ?? []);
}

/**
 * THE INSTALL THE HELD CHECKOUT IS WAITING FOR (a11ign/a11ign#4392): `host-install-pending`, one finding per installed unit (or the launcher) that runs a program the release
 * `update-tool` would move to lacks, and (a11ign/agent-org#714) one `package.json` finding when the release declares `dependencies` the tool's `node_modules` does not hold, which
 * `update-tool` installs itself and so reports only after that install failed. The questions live in `update-tool.ts`, which asks them before every move, so the hold and this report cannot disagree; it is in `hostUnitDrift`
 * so the gate's `hostDriftOrders` wakes `orchestrator` with the unit names from a tick that still runs. A host naming no `tool` has no checkout to hold, and reports nothing.
 * @param [deps] @returns {Finding[]}
 */
export function hostInstallPending(deps: ShippedDeps & { installedDir?: string; run?: (args: string[]) => string } = {}): Finding[] {
  const host = deps.host ?? homeHostConfig();
  if (host.tool === undefined) return [];
  // A HOST THAT RUNS THE INSTALLED TOOL HAS NO CHECKOUT TO HOLD (A11-354). Nothing moves host.json's `tool` there (it read v0.277.0 on 2026-10-27, and its `node_modules` held none of the
  // release's dependencies), so the finding could never clear, and its remedy installed from that stale tree. The units and files are installed from `current` by every update.
  if (installedToolLink(toolDir(deps.env ?? process.env, host.home)) !== null) return [];
  return installPendingFindings({ tool: host.tool, toolVersion: host.toolVersion ?? LATEST, binDir: host.binDir, prefix: unitPrefix(deps),
    installedDir: deps.installedDir ?? INSTALLED_DIR, read: deps.read, readDir: deps.readDir, run: deps.run });
}

/**
 * A UNIT THAT IS BYTE-CORRECT AND NAMES A PROGRAM THAT IS NOT THERE -- #2174's constraint 3.
 *
 * WHY EVERY OTHER CHECK HERE IS BLIND TO IT. `unitDrift` compares SHIPPED unit text against INSTALLED
 * unit text, so a unit installed perfectly from the tree agrees with the tree on both sides and reads
 * clean -- while `ExecStart` is repository-RELATIVE and resolves against the `WorkingDirectory` the unit
 * names, which is a DIFFERENT TREE from the one anybody installed from. A stale primary checkout, a
 * renamed script, a `WorkingDirectory` pointing at a worktree somebody deleted: in all three the unit is
 * current, `host:check` reads green, and the timer fails at its next firing on a missing file.
 *
 * MEASURED, AND IT IS WHY THIS EXISTS. Closing #2173 on 2026-09-23 the primary checkout happened to be
 * at `518de0e32` and carried `packages/agent-org/host/board-report-dispatch.sh`, so the 06:10Z board
 * edition would run. Had it been left at the `72c8fbcd5` it held earlier that day, every reading taken
 * that afternoon would have been identical and the firing would still have failed.
 *
 * **TWO FINDINGS, NEVER ONE.** "Differs from the tree" and "matches the tree and names something that is
 * not there" have different causes and different remedies -- the first is fixed by `host:install`, and
 * **the second is not fixed by it at all**, because installing the unit again reinstalls the same correct
 * text. Folding them into one finding would print the shared remedy against a fault the remedy cannot
 * touch, which is `uncovered`'s whole reason for existing one function down.
 *
 * IT READS THE INSTALLED TEXT, NOT THE SHIPPED TEXT, because the question is what the SERVICE MANAGER
 * will execute. A unit not installed at all is `unitDrift`'s finding and is skipped here, so one fault
 * never prints twice.
 *
 * WHAT IT CANNOT SEE, STATED. Only the three tools `programCandidates` can follow -- `node`, a shell, and
 * `pnpm run` through the WorkingDirectory's own `package.json`. A `bash -c '...'`, an opaque binary
 * or an absolute path outside the repository yields no candidate and is silently fine here; that is
 * `opaqueCommands`'s territory and this function does not pretend otherwise. A unit with no
 * `WorkingDirectory=` line is SKIPPED rather than guessed at -- a relative path would then resolve
 * against systemd's own default, and inventing a base directory to check against is how a checker starts
 * reporting faults that are really its own.
 * IT STILL READS THE SHIPPED TEXT, FOR ONE THING ONLY: whether the installed copy matches it. Found in
 * review of #2184 -- the finding's sentence claimed *"the unit is installed and matches the repository"*
 * on EVERY unit it charged, because it never looked. On a unit that is STALE that is a false statement
 * about the unit's state, and the remedy it prints from it (*"re-installing copies the same correct unit
 * again"*) is false too: re-installing REPLACES a stale text, and the repository's copy may name a
 * program that is there. The state is measured here and rendered by `missingProgramFinding`, so no
 * sentence in this file asserts a comparison that was never made.
 * @param [deps]
 * @returns
 */
export function missingUnitPrograms(deps: ShippedDeps & {
    shippedDir?: string; installedDir?: string; readDir?: typeof readdirSync;
    read?: typeof readFileSync; exists?: typeof existsSync; home?: string;
} = {}): Finding[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync, exists = existsSync, home = homedir() } = deps;
  return installedOrgUnits(installedDir, readDir, unitPrefix(deps)).flatMap((unit) => {
    const text = textOf(join(installedDir, unit), read);
    const installedCopy = installedCopyState(shippedUnitText(unit, deps), text);
    return missingForUnit(unit, text, { installedCopy, read, exists, home });
  });
}

/**
 * Units the project's prefix says are ours. The host runs others; those are not ours to have an opinion about.
 * @param dir @param {typeof readdirSync} readDir @param {string} prefix @returns {string[]}
 */
export function installedOrgUnits(dir: string, readDir: typeof readdirSync, prefix: string): string[] {
  try {
    // A COPY THE INSTALL KEPT (`<unit>.bak-<stamp>`, A11-354) IS NOT AN INSTALLED UNIT: systemd ignores it, and read as one it was a finding no install could clear.
    return (readDir(dir) as string[])
      .map(String).filter((n) => n.startsWith(prefix) && !KEPT_COPY.test(n));
  } catch {
    // NOT AN AGENT HOST, or a directory this process cannot read. `hostUnitDrift`'s `systemdUserAvailable`
    // gate has already answered the first; returning [] here keeps the second from being reported as a
    // clean host by a reader that never got to look.
    return [];
  }
}

/**
 * @param unit the string
 * @param text the INSTALLED unit's text, or `null` if unreadable
 * `installedCopy` HAS NO DEFAULT, deliberately. The sentence this function's findings print depends on
 * it, and a default would let a future caller re-acquire the exact false claim review caught in #2184 --
 * "matches the repository" said by a reader that never compared -- silently and by omission.
 * @param deps @returns {Finding[]}
 * @param deps.installedCopy the InstalledCopyState
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.home the string
 */
function missingForUnit(unit: string, text: string | null, { installedCopy, read = readFileSync, exists = existsSync, home = homedir() }: {
        installedCopy: InstalledCopyState; read?: typeof readFileSync;
        exists?: typeof existsSync; home?: string;
    }): Finding[] {
  // A UNIT WHOSE TEXT CANNOT BE READ IS `unitDrift`'s FINDING, NOT THIS ONE. Guessing at what an
  // unreadable unit starts would report a second fault for one cause, which is the thing the "two
  // findings, never one" rule above exists to get right in the other direction.
  if (text === null) return [];
  const dir = workingDirectoryOf(text);
  if (dir === null) return [];
  const scripts = packageScripts(dir, read);
  const missing = [...new Set(execCommands(text)
    .flatMap((command) => programCandidates(command, { repoRoot: dir, scripts, home })))]
    .filter((path) => !exists(path));
  return missing.map((path) => missingProgramFinding({ unit, path, dir, installedCopy }));
}

/**
 * The directory a relative `ExecStart` resolves against, or `null` when the unit declares none.
 *
 * LAST WINS, which is systemd's own rule for a repeated directive rather than a preference of ours: a
 * later `WorkingDirectory=` overrides an earlier one, and an EMPTY one resets it to the default, which
 * is a unit that declares no base directory and so is skipped. A first-match read would check a path
 * against a directory the service manager has already discarded.
 * @param unitText @returns {string | null}
 */
export function workingDirectoryOf(unitText: string): string | null {
  const matches = [...String(unitText ?? "").matchAll(/^WorkingDirectory=(.*)$/gm)]
    .map((m) => m[1].trim().replace(/^-/, "").trim());
  const last = matches.length === 0 ? null : matches[matches.length - 1];
  return last === null || last === "" ? null : last;
}

/**
 * ONE FAULT, THREE SENTENCES -- because the fault is the same in all three ("the program the service
 * manager will run is not there") and the REMEDY is not. The path is read off the INSTALLED text either
 * way; what changes is what this finding is entitled to say about the unit around it.
 * @returns
 */
function missingProgramFinding({ unit, path, dir, installedCopy }: { unit: string; path: string; dir: string; installedCopy: InstalledCopyState; }): Finding {
  return { unit, problem: "PROGRAM MISSING", missingProgram: path, installedCopy,
    detail: MISSING_PROGRAM_DETAIL[installedCopy](path, dir) };
}

/**
 * THREE STATES AND NOT A BOOLEAN, for the same reason `unitState.current` is nullable: "differs from the
 * repository" and "the repository does not ship this at all" are different facts with different remedies,
 * and an orphan answering `false` to "does it match?" would print the stale sentence at a unit that has
 * nothing to be stale against. `textOf` returns null for BOTH an absent and an unreadable shipped file;
 * an unreadable one is `unitDrift`'s finding and lands here as `unshipped`, whose sentence claims only
 * that this repository has no copy to compare -- which is what a reader that could not read one knows.
 * @param shippedText @param {string | null} installedText @returns {InstalledCopyState}
 */
function installedCopyState(shippedText: string | null, installedText: string | null): InstalledCopyState {
  if (shippedText === null) return "unshipped";
  return shippedText === installedText ? "current" : "stale";
}

/**
 * THE PERMISSION POSTURE, which is a host fact exactly as much as an installed timer is.
 *
 * MEASURED 2026-09-21. `orchestrator` did every step of the corpus backup, reached the upload, and
 * STOPPED: its own permission classifier refused the publish as "Modify Shared Resources". It could not
 * ask a human either -- `agentArgs` removes `AskUserQuestion` on purpose (#1744), because a session that
 * stops to ask is one herdr reports as `blocked` and nothing can wake. So the org was configured to be
 * UNABLE TO ACT AND UNABLE TO ASK, on exactly the class of operation that matters.
 *
 * WHY THE FLAG DID NOT COVER IT. `agentArgs` passes `--dangerously-skip-permissions`, but only on
 * `herdr agent start` -- when a session does not yet exist. herdr RESUMES one that does, as a bare
 * `claude --resume <uuid>` with no flags, and it re-resumes every session when it restarts itself: all
 * six came back at 18:47:27 that day in one instant, in auto mode. A LAUNCH FLAG CANNOT HOLD A POSTURE
 * ACROSS A RESUME, so the org silently reverted every time herdr bounced.
 *
 * USER-LEVEL SETTINGS ARE THE FIX AND PROJECT-LEVEL CANNOT SUBSTITUTE. `permissions.defaultMode` in
 * `~/.claude/settings.json` is read at process start, so a resume picks it up. The same key in the
 * repository's own `.claude/settings.json` does NOTHING -- verified twice here before the user-level one
 * was tried -- and that is correct design rather than a gap: a project file that could grant itself
 * bypass would make cloning a repository an escalation.
 *
 * SO THIS CHECKS AND CANNOT FIX. The file is outside the repository, which is exactly why it needs a
 * check: nothing here can enforce it, and nothing here would have noticed it revert.
 * @param [deps]
 * @param deps.settingsPath the string
 * @param deps.read the read
 * @param deps.exists the exists
 * @returns
 */
export function permissionModeDrift({ settingsPath = `${process.env.HOME ?? ""}/.claude/settings.json`,
  read = readFileSync, exists = existsSync }: { settingsPath?: string; read?: typeof readFileSync; exists?: typeof existsSync; } = {}): Finding[] {
  const name = "~/.claude/settings.json";
  const remedy = "Set `permissions.defaultMode` to \"bypassPermissions\". A launch flag does not survive "
    + "herdr resuming the session, so this file is the only thing that holds.";
  if (!exists(settingsPath)) {
    return [{ unit: name, problem: "NO SETTINGS FILE",
      detail: `absent, so every session runs under the default classifier. ${remedy}` }];
  }
  let mode;
  try {
    mode = JSON.parse(String(read(settingsPath)))?.permissions?.defaultMode ?? null;
  } catch (cause) {
    // A FILE THAT CANNOT BE PARSED IS NOT A FILE THAT SAYS "default". Reporting it as the wrong mode
    // would send a reader to change a key in a file that will not load whatever they put in it.
    return [{ unit: name, problem: "UNREADABLE",
      detail: `could not be parsed (${(cause as Error).message}), so the permission posture `
        + "is UNKNOWN rather than wrong. Fix the JSON first." }];
  }
  if (mode === "bypassPermissions") return [];
  return [{ unit: name, problem: "ORG IS IN AUTO MODE",
    detail: `permissions.defaultMode is ${mode === null ? "unset" : `\`${mode}\``}. Sessions cannot act `
      + "on shared resources and cannot ask either (AskUserQuestion is removed by agentArgs, #1744), so "
      + `they stop mid-task with no signal. ${remedy}` }];
}

/**
 * THE EFFORT SETTING THAT GOES WITH A MODEL IS HOST STATE TOO (#2783). `modelSettings.<model id>.effortLevel` in
 * `~/.claude/settings.json` is keyed by the exact model id, so moving the org to a new model drops every session to that
 * model's default effort until somebody adds the entry -- and nothing in the repository recorded that anybody had.
 * Checked against `DECLARED_CLAUDE_MODELS`: a declared model whose entry is missing, unrecognised or LOWER is a finding;
 * higher is not (nobody is hurt by more effort than the org asked for).
 *
 * CHECKS AND CANNOT FIX, for `permissionModeDrift`'s reason: the file is outside the repository. An absent or
 * unparseable file is `permissionModeDrift`'s finding and is not repeated here -- it already says the posture is
 * unknown, and a second copy would only send a reader to the same file twice.
 * @param [deps]
 * @param deps.settingsPath the string
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.declared the Record
 * @returns
 */
export function modelEffortDrift({ settingsPath = `${process.env.HOME ?? ""}/.claude/settings.json`,
  read = readFileSync, exists = existsSync, declared = DECLARED_CLAUDE_MODELS }: {
        settingsPath?: string; read?: typeof readFileSync; exists?: typeof existsSync;
        declared?: Record<string, { id: string; effortLevel: string; }>;
    } = {}): Finding[] {
  if (!exists(settingsPath)) return [];
  let entries;
  try {
    entries = JSON.parse(String(read(settingsPath)))?.modelSettings ?? {};
  } catch {
    return [];
  }
  const rank = (level: unknown) => CLAUDE_EFFORTS.indexOf((level as never));
  return Object.entries(declared).flatMap(([alias, { id, effortLevel }]) => {
    const has = entries?.[id]?.effortLevel;
    if (rank(has) >= rank(effortLevel)) return [];
    const found = has === undefined ? "has no entry" : `is ${JSON.stringify(has)}`;
    return [{ unit: "~/.claude/settings.json", problem: `EFFORT NOT SET FOR ${id}`,
      detail: `modelSettings.${id}.effortLevel ${found}, and the org declares \`${effortLevel}\` for \`${alias}\` `
        + "(worker-profile.ts `DECLARED_CLAUDE_MODELS`), so sessions on it run at the model's default effort. "
        + `Add \`"modelSettings": { "${id}": { "effortLevel": "${effortLevel}" } }\` by hand: this check cannot fix a `
        + "file outside the repository." }];
  });
}

/**
 * The labels of the row a worker is named for, or `null` when GitHub would not say. `gh api` spends the REST pool and not GraphQL's, which
 * the gate's every-tick reads already strain (#4148).
 * @param row @returns {string[] | null}
 */
export function readRowLabels(row: number): string[] | null {
  try {
    return rows().restLabelNamesOf({ repo: REPO, number: row, run: rows().runnerWith({ timeoutMs: 30_000 }) });
  } catch {
    return null;  // unreadable is not "unlabelled": the caller does not take a tier from it, and judges the worker as any other
  }
}

/**
 * The (tracker key, row) an engineer instance is named for, or `null` when the name is none: `worker-<n>` for the first tracker's row (key `""`) and
 * `worker-<key>-<n>` for a declared tracker's, the grammar `row-claim`'s `claimNames` writes. A key is never one that ends in `-<digits>`, so a name
 * cannot parse two ways, and a key no tracker declares (`worker-capture-2407`) names no worker's row.
 * @param name @param {() => readonly string[]} trackerKeys
 * @returns
 */
export function workerInstance(name: string, trackerKeys: () => readonly string[]): { key: string; number: number } | null {
  const found = /^worker-(?:([a-z0-9-]+)-)?([1-9][0-9]*)$/.exec(name);
  if (found === null) return null;
  const key = found[1] ?? "";
  const keyUnusable = key !== "" && (/-[0-9]+$/.test(key) || !trackerKeys().includes(key));
  if (keyUnusable) return null;
  return { key, number: Number(found[2]) };
}

/**
 * The model id a roster `model` stands for, or `null` when this file knows no id for it. The launcher passes the value to `--model` UNCHANGED
 * (`seatStartFlags`, wake.ts) and the `claude` CLI resolves it, so what can be resolved here is what the org itself names: a full id as written,
 * `haiku` as `HAIKU_MODEL_ID`, and the aliases `declared` is keyed by. A context suffix (`opus[1m]`) names a window, not a model, so it is dropped before comparing (not checked against a live transcript).
 * @param model @param {Record<string, { id: string }>} declared
 * @returns
 */
export function declaredModelId(model: string, declared: Record<string, { id: string }>): string | null {
  const base = model.replace(/\[[^\]]*\]$/, "");
  if (base.includes("-")) return base;  // a full id, as `profileFor` reads one
  if (base === "haiku") return HAIKU_MODEL_ID;
  return declared[base]?.id ?? null;
}

/**
 * THE FIRST LINE OF `host:check` AND `host:install` (#1505): which checkout the project's units were read from, and its HEAD. Two directories on one
 * host gave one reading `1 problem` and another `14 files not shipped`, and neither said which checkout it had read. The checkout is the one `dir`
 * belongs to (`git rev-parse --show-toplevel`), so the line names the directory actually read, even one a test hands in.
 * @param dir the project's units directory, or null for a run that reads none @returns {string}
 */
export function projectUnitsLine(dir: string | null, { read = readdirSync }: { read?: typeof readdirSync } = {}): string {
  if (dir === null) return "project units: none read -- this run reads no project units directory.\n";
  const files = namesIn(dir, read).length;
  let checkout = dir;
  let head = "no HEAD (not a git checkout)";
  try {
    const [top, sha] = execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel", "--short", "HEAD"],
      { encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    checkout = top;
    head = sha;
  } catch {
    // A missing or unversioned directory is the case this line exists to show, so the line still names the directory it tried.
  }
  return `project units read from ${checkout} @ ${head}, ${files} files\n`;
}
