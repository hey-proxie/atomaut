/**
 * Split out of `src/host-units/shipped-unit-texts-and-declarations.ts` so every part stays within 500 lines (max-lines burndown, module 36 declarations).,Moved: ANALYSABLE_TOOLS, GH_REPO_ENV, HostConfig, INLINE_CODE_OPTIONS, OPTIONAL_UNITS, OTHER_TOOL_FORMS, PACKAGE_RUNNERS, PLUGIN_HOST_SCRIPTS, REPO_ROOT, SHELLS, SHIPPED_DIR, ScriptBases, StageRuns, TOOL_ENTRIES, TOOL_ROOT, TOOL_SRC, commandWords, declaredProjectKeys, entriesFromCommand, escapedCharacter, execCommands, expandLeadingHome, isPath, logicalLines, namesIn, opaqueCommands, packageScripts, programCandidates, replaceOnce, rosterFileOf, scriptOfNode, scriptPaths, stageRuns, textOf, toolBaseOf, unitEntryPoints. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentOrgCommand } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { COMMANDS } from "../commands.ts";
import { HOME_CHECKOUT, HOME_SETTINGS, ProjectDeclarationRefusal } from "../project-config.ts";
import { roleBriefPath } from "../project-roles.ts";
import { HostConfigRefusal } from "../host-config.ts";

/**
 * Where the TOOL keeps the units and scripts it ships: the unit templates (each a service and a timer, #2620, child 3f of #69). The `gh` routing wrapper and the scripts that run `gh` (the board-report dispatcher and the
 * two reports' posts) are the GitHub plugin's since A11-160: see {@link PLUGIN_HOST_DIR}.
 */
export const SHIPPED_DIR = fileURLToPath(new URL("../../host/", import.meta.url));

/** The scripts of {@link PLUGIN_HOST_DIR}, by name: the host directory no longer holds them, and `shippedHostScripts` reads both. */
export const PLUGIN_HOST_SCRIPTS: readonly string[] = Object.freeze(["board-report-dispatch.sh", "manager-spend-post.sh", "trace-weekly-post.sh"]);

/**
 * The checkout every shipped unit names as its `WorkingDirectory`, so an `ExecStart` path resolves. It is the PROJECT's (`HOME_CHECKOUT`), not
 * the tool's: the units, the `package.json` scripts and the git history it reads all live there, and they are where the tool is installed
 * beside the project it serves only when `$ATOMAUT_HOST` says so (#2879).
 */
export const REPO_ROOT = HOME_CHECKOUT;

// The tool's own `src/`, where `commands.ts`'s programs live: known from where this module runs, never from the project's layout.
const TOOL_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The tool's own entries in `SHIPPED_DIR`. A template is named without its prefix; the project supplies that. */
export const TOOL_ENTRIES = Object.freeze([
  "board-report.service.in", "board-report.timer.in",
  "work-tick.service.in", "work-tick.timer.in", "worktree-prune.service.in", "worktree-prune.timer.in",
  // #2867: the shadow window's own pair, installed BESIDE the work-tick unit and sharing none of its text.
  "shadow-window.service.in", "shadow-window.timer.in",
  // #2901: the chairman-messaging watcher's pair, OPTIONAL (`OPTIONAL_UNITS`): classified here so it is never "unclassified", listed and installed only when asked for.
  "chairman-watch.service.in", "chairman-watch.timer.in",
  // #3025: the listener's service, the watcher's long-running half. Optional on the same key; it has no timer, because no clock starts it.
  "chairman-listen.service.in",
  // #3532: the `atomaut` launcher, COPIED to `binDir` like `gh` (`agentOrgLauncher`) and not a unit.
  "atomaut",
  // a11ign/a11ign#3627: the weekly token-efficiency report's pair and the script it runs, beside the board dispatcher's and shaped like them.
  "trace-weekly.service.in", "trace-weekly.timer.in",
  // a11ign/a11ign#4505 (Move 2/3), agent-org#912: the daily manager-spend reading's pair and the script it runs, beside the weekly report's and shaped like it.
  "manager-spend-post.service.in", "manager-spend-post.timer.in",
  // a11ign/a11ign#3515: the trace pages' pair. The service runs `src/trace/publish.ts`, which decides whether a head has moved; the timer is only a clock.
  "trace-publish.service.in", "trace-publish.timer.in",
  // a11ign/agent-org#1159: the trace pages' server, a long-running sibling of the publisher (`LONG_RUNNING_TEMPLATES`): the tailnet's proxy mount points at its loopback port.
  "trace-publish-serve.service.in",
  // a11ign/agent-org#498: the trace store's own five-minute clock. The service runs `src/trace/freshness.ts` (ingest, then the freshness check and its once-per-episode incident); the timer is only a clock.
  "trace-ingest.service.in", "trace-ingest.timer.in",
  // a11ign/a11ign#3849: the /tmp fixture janitor's pair, and the user-level tmpfiles rule that ages the private tmp root out (not a unit: `installTmpfiles` copies it).
  "tmp-prune.service.in", "tmp-prune.timer.in", "a11ign-tmp.tmpfiles.conf.in",
  // a11ign/a11ign#4071: the OTel receiver's service, a long-running one (`LONG_RUNNING_TEMPLATES`) with no timer, as the chairman listener's is.
  "otel-receiver.service.in",
  // agent-org#980: the GitHub event receiver's service, long-running with no timer, and OPTIONAL on the HOST's declaration (`HOST_OPTIONAL_UNITS`): shipped only for `events.source: webhook`, or for a `poll` host that opens the funnel (the feed is proven before the gate reads it, a11ign/a11ign#5197).
  "event-receiver.service.in",
  // a11ign/a11ign#5197: the receiver's Tailscale Funnel, a oneshot that stays active (`LONG_RUNNING_TEMPLATES`), OPTIONAL on the HOST's `events.tunnel`.
  "event-tunnel.service.in",
  // a11ign/a11ign#4053: the drained kernel reboot's pair. The service runs `host-kernel.ts --reboot`; the timer is the hour `ceo` named and has NO `Requires=`, so `host:install` never reboots.
  "kernel-reboot.service.in", "kernel-reboot.timer.in",
  // a11ign#4879: the daily confidence reading's pair. The service runs `decision-confidence-post.ts`, which posts once per UTC day and dedupes itself; the timer is only a clock.
  "confidence-post.service.in", "confidence-post.timer.in",
  // a11ign#5127: the after-crash unit, run once at boot BEFORE the tick timer; it has no timer of its own (`WantedBy=default.target`, `RemainAfterExit`).
  "crash-recover.service.in",
  // a11ign#4823: the `claude` seat wrapper, COPIED like `gh` (`seatWrapperFiles`) but into the first directory on a pane's PATH, not `binDir`.
  "claude",
]);

/**
 * TEMPLATES THAT SHIP ONLY FOR A PROJECT THAT ASKS FOR THEM (#2901; docs/messaging.md decision 1, "Optional and off by default"): template -> the
 * top-level key of `.agent-org/project.json` whose PRESENCE turns it on. Absent, the unit is not in `shippedUnits`, so `host:check` neither lists
 * nor misses it, `host:install` does not write it, and an installed copy is an orphan that the install removes -- deleting the key is the off switch.
 * Presence only: whether the key is VALID is `messaging/config.ts`'s refusal, and an invalid one still installs the clock, which then refuses.
 */
export const OPTIONAL_UNITS = (Object.freeze({
  "chairman-watch.service.in": "messaging", "chairman-watch.timer.in": "messaging",
  "chairman-listen.service.in": "messaging",
}) as Readonly<Record<string, string>>);

export type HostConfig = import("../host-config.ts").HostConfig;

/**
 * A declared `beforeTick` split into words, the ONE way both questions below read it: `parseBeforeTick` accepts any command whose
 * `trim()` is unchanged, so a tab or a run of spaces between the words is a declaration it let through, and a split on a single
 * space would read `atomaut<TAB>primary:update` as one word that is not the tool's and leave the project's pinned copy running.
 * @param command @returns {string[]}
 */
export const commandWords = (command: string): string[] => command.split(/\s+/);

/**
 * THE REPOSITORY EVERY AMBIENT `gh` CALL ASKS ABOUT, stated by the unit because the tool no longer runs inside the project (#2974, measured
 * 2026-10-02 15:01Z on the first tick after the cut). `gh` without `--repo` reads the repository of its working directory, and the tool's
 * is now `agent-org`: the gate printed 1 order where the same gate from the project's directory printed 12, and `label list` found no
 * `answer:` label at all. `GH_REPO` is what `gh` itself honours, it is inherited by every child the tick spawns, and a call that scopes to
 * another repository (`defaultRun`'s own `GH_REPO`) overrides it, so the one line aims every read at the project and breaks no scoped one.
 */
export const GH_REPO_ENV = "GH_REPO";

/**
 * THE OTHER SHIPPED SERVICES' TOOL FORM (#2974: cut-over 3 of 6, "every unit the tool ships names the `agent-org` checkout and no
 * `packages/agent-org` path"): template -> the anchored lines that change. Each is a one-line pattern that must match exactly once, and
 * `$CHECKOUT` stands for the primary project's checkout in the replacement, because `prune-worktrees.ts` takes the repository it
 * prunes as an argument (its cwd is now the tool's, not the project's) and the board dispatcher reads `$ATOMAUT_PROJECT`.
 * `WorkingDirectory` is handled for all of them, below; the work-tick unit has its own function (`workTickToolForm`).
 * @type {Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>>}
 */
export const OTHER_TOOL_FORMS: Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>> = Object.freeze({
  "worktree-prune.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run worktrees:prune -- --apply$/m, "ExecStart=%h/.local/bin/node src/prune-worktrees.ts --apply $CHECKOUT"],
  ],
  "board-report.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/board-report-dispatch\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/board-report-dispatch.sh"],
  ],
  // THE WEEKLY TOKEN-EFFICIENCY POST (a11ign/a11ign#3627): the same two lines as the board dispatcher, for the same reason (the script reads `$ATOMAUT_PROJECT`).
  "trace-weekly.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/trace-weekly-post\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/trace-weekly-post.sh"],
  ],
  // THE DAILY MANAGER-SPEND POST (a11ign/a11ign#4505, agent-org#912): the same two lines as the weekly report's, for the same reason (the script reads `$ATOMAUT_PROJECT`).
  "manager-spend-post.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/manager-spend-post\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/manager-spend-post.sh"],
  ],
  // THE /TMP FIXTURE JANITOR (a11ign/a11ign#3849): run from the tool's checkout, like the prune above it.
  "tmp-prune.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/prune-tmp\.ts --apply --timer$/m, "ExecStart=%h/.local/bin/node src/prune-tmp.ts --apply --timer"],
  ],
  // THE TRACE PAGES (a11ign/a11ign#3515): run from the tool's checkout as the shadow window's script is, and told where the host's declaration is (added for every tool form).
  "trace-publish.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/publish\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/publish.ts"],
  ],
  // THE TRACE STORE'S CLOCK (a11ign/agent-org#498): run from the tool's checkout as the pages' script is.
  "trace-ingest.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/freshness\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/freshness.ts"],
  ],
  // THE CHAIRMAN-MESSAGING PAIR (#3443): they ran `pnpm run messaging:*` from the PROJECT's checkout, which is the version the project's lockfile pins and not the
  // tool checkout's, so the host ran two versions of one tool and the older one ran everything the chairman touches. The scripts are `package.json`'s own
  // (`messaging:listen` -> `src/messaging/listen.ts`, `messaging:watch` -> `src/messaging/watch.ts`), run directly, which is the form `worktree-prune` has.
  "chairman-listen.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run messaging:listen$/m, "ExecStart=%h/.local/bin/node src/messaging/listen.ts"],
  ],
  "chairman-watch.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run messaging:watch$/m, "ExecStart=%h/.local/bin/node src/messaging/watch.ts"],
  ],
  // THE TRACE PAGES' SERVER (a11ign/agent-org#1159): run from the tool's checkout, like the publisher it serves.
  "trace-publish-serve.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace-publish-serve\.ts$/m, "ExecStart=%h/.local/bin/node src/trace-publish-serve.ts"],
  ],
  // THE OTEL RECEIVER (a11ign/a11ign#4071): run from the tool's checkout, like the trace pages' script.
  "otel-receiver.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/otel-receiver\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/otel-receiver.ts"],
  ],
  // THE GITHUB EVENT RECEIVER (agent-org#980): run from the tool's checkout, like the OTel receiver; the flags after the program are rendered from the host's declaration.
  "event-receiver.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/event-receiver\.ts /m, "ExecStart=%h/.local/bin/node src/event-receiver.ts "],
  ],
  // THE EVENT RECEIVER'S FUNNEL (a11ign/a11ign#5197): `up` and `down` of `src/event-tunnel.ts`, which reads the path and the port from the host's declaration.
  "event-tunnel.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/event-tunnel\.ts up$/m, "ExecStart=%h/.local/bin/node src/event-tunnel.ts up"],
    [/^ExecStop=-%h\/\.local\/bin\/node packages\/agent-org\/src\/event-tunnel\.ts down$/m, "ExecStop=-%h/.local/bin/node src/event-tunnel.ts down"],
  ],
  // THE DRAINED KERNEL REBOOT (a11ign/a11ign#4053): run from the tool's checkout, like the receiver above.
  "kernel-reboot.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/host-kernel\.ts --reboot$/m, "ExecStart=%h/.local/bin/node src/host-kernel.ts --reboot"],
  ],
  // THE DAILY CONFIDENCE READING (a11ign#4879): run from the tool's checkout, like the receiver above; the template names `ATOMAUT_HOST` itself, as the shadow window's does.
  "confidence-post.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m, "ExecStart=%h/.local/bin/node src/decision-confidence-post.ts"],
  ],
  // THE AFTER-CRASH UNIT (a11ign#5127): run from the tool's checkout, like the kernel reboot above.
  "crash-recover.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/crash-recover\.ts$/m, "ExecStart=%h/.local/bin/node src/crash-recover.ts"],
  ],
  "shadow-window.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/shadow-window\.ts /m, "ExecStart=%h/.local/bin/node src/shadow-window.ts "],
  ],
});

/** @param dir @param {typeof readdirSync} read @returns {string[]} */
export function namesIn(dir: string, read: typeof readdirSync): string[] {
  try {
    return read(dir).map(String);
  } catch {
    return [];
  }
}

/**
 * The top-level keys the project's declaration holds. UNREADABLE IS A THROW, never "none": an optional unit silently dropped because the file that
 * says whether to install it could not be read is the failure this module exists to refuse.
 * @param [root] @param {typeof readFileSync} [read] @returns {Set<string>}
 */
export function declaredProjectKeys(root: string = HOME_SETTINGS, read: typeof readFileSync = readFileSync): Set<string> {
  const path = join(root, ".agent-org/project.json");
  try {
    const parsed = JSON.parse(String(read(path, "utf8")));
    return new Set(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? Object.keys(parsed) : []);
  } catch (cause) {
    throw new Error(`${path}: cannot tell which optional units it asks for (${(cause as Error).message})`, { cause });
  }
}

/** @param text @param {RegExp} anchor a one-line, multiline-flag pattern @param {string} line */
export function replaceOnce(text: string, anchor: RegExp, line: string) {
  const found = text.match(new RegExp(anchor.source, "gm")) ?? [];
  if (found.length !== 1) {
    throw new HostConfigRefusal(anchor.source, `matches ${found.length} lines of the unit it renders, not one; decision 3's tool form cannot be placed`, "the unit template");
  }
  return text.replace(anchor, () => line);
}

export function rosterFileOf(projectRoot: string | undefined): { path: string } | { labels: [] | null } {
  try {
    return { path: roleBriefPath("sessions.json", projectRoot).absolute };
  } catch (cause) {
    const declaresNone = cause instanceof ProjectDeclarationRefusal && cause.field === "roles" && cause.message.includes("it is missing");
    return { labels: declaresNone ? [] : null };
  }
}

/**
 * The single character a C-style escape stands for; anything unrecognised stands for itself.
 * @param char @returns {string}
 */
export function escapedCharacter(char: string): string {
  const named: Record<string, string> = { n: "\n", t: "\t", s: " " };
  return named[char] ?? char;
}

/** Node's inline-code options: what follows is CODE to evaluate (a unit's load check, `node -e "import('./x.ts')"`), so there is no script file to name. */
const INLINE_CODE_OPTIONS = new Set(["-e", "--eval", "-p", "--print"]);

/**
 * Every repository file a unit starts, across all of its `Exec*` directives.
 * @param unitText @param {Parameters<typeof entriesFromCommand>[1]} [deps] @returns {string[]}
 */
export function unitEntryPoints(unitText: string, deps: Parameters<typeof entriesFromCommand>[1] = {}): string[] {
  const withBase = { ...deps, cwd: toolBaseOf(unitText, deps.repoRoot) };
  return [...new Set(execCommands(unitText).flatMap((command) => entriesFromCommand(command, withBase)))];
}

type ScriptBases = { repoRoot: string; cwd: string | undefined; home: string };

type StageRuns = { files: string[] } | { script: string };

/** The tool's own root: where a unit run from the tool's checkout finds the `src/` and `host/` paths it names. */
const TOOL_ROOT = resolve(SHIPPED_DIR, "..");

/**
 * The package managers whose `<tool> run <script>` is followed through package.json. `pnpm` is here since
 * #2892 moved the host's units onto it: a unit that spelled it and a parser that did not know it would
 * have scored every one of them OPAQUE, and `unitsSpendingGh` would have lost them without a failure.
 */
const PACKAGE_RUNNERS = new Set(["npm", "npx", "pnpm"]);

/** The only tools `entriesFromCommand` can follow into a repository file WITHOUT a path to check. */
const ANALYSABLE_TOOLS = new Set(["node", ...PACKAGE_RUNNERS]);

/**
 * The interpreters that take the file to run as their first argument. NOT in `ANALYSABLE_TOOLS`, and the
 * split is the point: `pnpm run <name>` is followable because package.json answers it, while
 * `/usr/bin/bash <path>` is followable only when the PATH lands inside this repository. A `bash` that
 * starts something out of tree is exactly as opaque as the bare path it replaced.
 */
const SHELLS = new Set(["bash", "sh", "dash"]);

/**
 * AN `Exec*=` COMMAND THIS REPOSITORY CANNOT READ -- and NOT ASKED must not report as CLEAN (#1993).
 *
 * MEASURED 2026-09-22. `a11ign-board-report.service` starts `~/.local/bin/board-report-dispatch.sh`,
 * a host script this tree does not ship. `unitEntryPoints` follows `node <file>` and `pnpm run <script>`
 * and nothing else, so for this unit it returned the empty list -- and an empty list of entry points
 * reached no `gh` spawn, which `unitsSpendingGh` scored exactly as it scores a unit that genuinely
 * spawns nothing. The unit spends a human's REST pool daily on two `gh` subcommands.
 *
 * So the question a bare path answers is UNKNOWN, not NO, and the conservative reading is the only safe
 * one: a unit that starts something this repository cannot read must SAY which account it acts as,
 * because nothing here can ever work out whether it needs to.
 *
 * TWO WAYS TO NOT BE OPAQUE, and #1998 added the second. The first is the tool: `pnpm`/`npm`/`npx`/`node` can
 * be followed by name. The second is the FILE: any command that resolves to something this repository
 * ships is readable whatever started it -- which is the only reading under which the board dispatch
 * stops being charged because its script was READ, rather than because the unit left the population.
 * An unreadable command with a `gh` in it and an unreadable command without one are still the same
 * answer here, and that answer is still UNKNOWN.
 * @param unitText @param {Parameters<typeof entriesFromCommand>[1]} [deps] @returns {string[]}
 */
export function opaqueCommands(unitText: string, deps: Parameters<typeof entriesFromCommand>[1] = {}): string[] {
  const withBase = { ...deps, cwd: toolBaseOf(unitText, deps.repoRoot) };
  return execCommands(unitText).filter((command) =>
    !ANALYSABLE_TOOLS.has(basename(command.split(/\s+/).filter(Boolean)[0] ?? ""))
    && entriesFromCommand(command, withBase).length === 0);
}

/**
 * THE FILES A SHELL COMMAND WOULD ACTUALLY RUN, following `pnpm run` through package.json.
 * `ExecStart=/usr/bin/pnpm run corpus:snapshot` is a path to `corpus-snapshot.mjs` with one hop in
 * between, and a check that stopped at the word `npm` would see no entry point at all and pass.
 *
 * A SHELL IS THE THIRD INTERPRETER AND IT ARRIVED LAST (#1998). `/usr/bin/bash <path>` is read exactly
 * as `/usr/bin/node <path>` is, and the path is RELATIVE TO THIS CHECKOUT rather than to the
 * `WorkingDirectory` the unit names -- which is what makes the answer the same in the primary checkout,
 * in a worktree and in CI. `bash -c '...'` resolves to nothing and is correctly left unread.
 * @param command the string
 * @param [deps]
 * @param deps.repoRoot the string
 * @param deps.scripts the Record
 * @param deps.exists the exists
 * @param deps.cwd the string
 * @returns absolute paths, deduplicated, that exist
 */
export function entriesFromCommand(command: string, { repoRoot = REPO_ROOT, scripts = packageScripts(repoRoot), cwd,
  exists = existsSync }: { repoRoot?: string; scripts?: Record<string, string>; exists?: typeof existsSync; cwd?: string; } = {}): string[] {
  return programCandidates(command, { repoRoot, scripts, cwd }).filter((entry) => exists(entry));
}

/**
 * THE SAME RESOLUTION AS `entriesFromCommand`, WITHOUT THE `exists` FILTER -- split out for #2174.
 *
 * `entriesFromCommand` answers "which repository files does this unit run", so filtering to the ones
 * that exist is right there: a path that resolves to nothing is not a file whose `gh` spend anyone can
 * analyse. **That filter is also why that function structurally cannot answer #2174's constraint 3** --
 * a unit naming a program that is not there returns `[]`, indistinguishable from a unit naming no
 * repository file at all. The candidate list is the thing both questions need, so it is computed once
 * here and each caller applies its own predicate.
 *
 * EXTRACTED RATHER THAN RETYPED, and that is the point: a second copy of this resolution would be a
 * second answer to "what does this unit run", and `regionRefusalReason`'s own header already records
 * what a hand-written second reader cost when it disagreed with the shared one in BOTH directions.
 * A unit run from the TOOL'S checkout (`toolForm`, #2974) starts `node src/work-tick.ts`, which is relative to the tool and not to the
 * project, so a `cwd` adds that base as a SECOND candidate; the caller's `exists` keeps the real one.
 * @param command the string
 * @param [deps]
 * @param deps.repoRoot the string
 * @param deps.scripts the Record
 * @param deps.cwd A unit run from the TOOL'S checkout (`toolForm`, #2974) starts `node src/work-tick.ts`, which is relative to the tool and not to the project, so a `cwd` adds that base as a SECOND candidate
 * @param deps.home the string
 * @returns absolute paths, deduplicated, WHETHER OR NOT THEY EXIST
 */
export function programCandidates(command: string, { repoRoot = REPO_ROOT,
  scripts = packageScripts(repoRoot), cwd, home = homedir() }: { repoRoot?: string; scripts?: Record<string, string>; cwd?: string; home?: string; } = {}): string[] {
  const entries: string[] = [];
  const seen = new Set();
  const follow = (text: string) => {
    for (const stage of String(text).split(/\|\||&&|[|;]/)) {
      const runs = stageRuns(stage, { repoRoot, cwd, home });
      if ("script" in runs) followScript(runs.script); else entries.push(...runs.files);
    }
  };
  const followScript = (name: string) => {
    if (seen.has(name) || typeof scripts[name] !== "string") return;
    seen.add(name);
    follow(scripts[name]);
  };
  follow(command);
  return [...new Set(entries)];
}

/** The repository's own npm scripts, which is how a unit's `pnpm run <name>` becomes a file path. */
export function packageScripts(repoRoot = REPO_ROOT, read = readFileSync) {
  try {
    return (JSON.parse(String(read(join(repoRoot, "package.json")))).scripts ?? {} as Record<string, string>);
  } catch {
    // NO SCRIPTS RESOLVE, so every `pnpm run` command yields no entry point and `unitsSpendingGh` comes
    // back empty. That is a SILENT PASS, and the only thing standing between it and a green suite is
    // the non-emptiness assertion on that population -- which is why that assertion is the control and
    // not a nicety.
    return {};
  }
}

function stageRuns(stage: string, bases: ScriptBases): StageRuns {
  const argv = stage.trim().split(/\s+/).filter(Boolean);
  const tool = basename(argv[0] ?? "");
  // node's own leading options (`--import=<preload>`, #3038) are not the script; `bash -c` stays unread, as `isPath` says.
  const script = tool === "node" ? scriptOfNode(argv.slice(1)) : argv[1];
  // The project's scripts run the tool through its one bin (`atomaut worktrees:prune`, #2975), which is the table's program, not a path.
  const command = agentOrgCommand([tool, ...argv.slice(1)]);
  if (command !== null && Object.hasOwn(COMMANDS, command)) return { files: [resolve(TOOL_SRC, (COMMANDS as Record<string, string>)[command])] };
  const scriptRun = (tool === "node" || SHELLS.has(tool)) && isPath(script);
  if (scriptRun) return { files: scriptPaths(script, bases) };
  return PACKAGE_RUNNERS.has(tool) && argv[1] === "run" && argv[2] ? { script: argv[2] } : { files: [] };
}

function scriptPaths(script: string, { repoRoot, cwd, home }: ScriptBases): string[] {
  // systemd expands `%h` (and `$HOME`) in ExecStart before anything runs, so the file it starts is under the home, not the WorkingDirectory (#1112).
  const path = expandLeadingHome(script, home);
  return [resolve(repoRoot, path), ...(cwd === undefined ? [] : [resolve(cwd, path)])];
}

/**
 * An argument that could be a script path, as opposed to an OPTION -- `bash -c`, `node --enable-source-maps`.
 *
 * FOUND BY #2174, AND IT WAS A LATENT FALSE POSITIVE THAT NOTHING COULD SEE. This file's own header has
 * claimed since #1998 that "`bash -c '...'` resolves to nothing and is correctly left unread" -- and it
 * did not. `-c` was resolved as a path to `<repoRoot>/-c`, and the ONLY reason nothing ever reported it
 * was `entriesFromCommand`'s `exists` filter, which drops a file that is not there. The claim was true by
 * accident of a filter applied for a different reason.
 *
 * `missingUnitPrograms` asks the OPPOSITE question -- which candidates do NOT exist -- so that accident
 * reversed into a finding: every unit running `bash -c` would have been reported as naming a missing
 * program `<WorkingDirectory>/-c`. The check would have been noisiest on exactly the units it understands
 * least, which is how a real finding gets silenced.
 *
 * So the rule is stated here rather than left to a filter: an argument beginning `-` is an option, and an
 * option is not a path. `entriesFromCommand`'s behaviour is unchanged -- it dropped these anyway -- and
 * the header's claim is now true because of a decision instead of a coincidence.
 * @returns
 */
function isPath(arg: string | undefined): arg is string {
  return typeof arg === "string" && arg !== "" && !arg.startsWith("-");
}

/**
 * THE LEADING HOME SPECIFIER, EXPANDED AS SYSTEMD EXPANDS IT (#1112). `%h/repos/control/src/fleet-watch.ts` is the file the service
 * manager runs, and `resolve` would otherwise join it under the unit's WorkingDirectory as a literal `%h` directory, which is how a
 * present program was reported as PROGRAM MISSING. ONLY THE LEADING SPECIFIER: a `%h` later in an argument is left as written.
 * `~` is deliberately NOT here: systemd does not expand it in ExecStart, so reading it as the home would call a missing program present.
 * @param path @param {string} home @returns {string}
 */
function expandLeadingHome(path: string, home: string): string {
  return path.replace(/^(?:%h|\$HOME|\$\{HOME\})(?=\/|$)/, home);
}

/**
 * The first argument node would run as a script: past its flags, and past the VALUE of a spaced `--import` (`--import <module>`), which is not a path.
 * Nothing at all when node is handed inline code (`-e`, `-p`, `--eval`, `--print`, or their `=` forms, #581): the next token is the code, and
 * returning it made `host:check` charge `<WorkingDirectory>/"import('./x.ts')"` as a missing program for a unit whose load check exits 0.
 */
function scriptOfNode(args: string[]): string | undefined {
  for (let argIndex = 0; argIndex < args.length; argIndex += 1) {
    if (INLINE_CODE_OPTIONS.has(args[argIndex]) || /^--(?:eval|print)=/.test(args[argIndex])) return undefined;
    if (args[argIndex] === "--import") argIndex += 1;
    else if (!args[argIndex].startsWith("-")) return args[argIndex];
  }
  return undefined;
}

/**
 * Every `Exec*=` command a unit runs, with systemd's own prefixes stripped (`-` ignore failure,
 * `@` argv[0] override, `+`/`!` privilege). Every `Exec` directive rather than the two this row found,
 * so an `ExecStopPost` that spends the pool is not a second incident.
 * @param unitText @returns {string[]}
 */
export function execCommands(unitText: string): string[] {
  return [...String(unitText ?? "").matchAll(/^Exec[A-Za-z]*=(.*)$/gm)]
    .map((m) => m[1].trim().replace(/^[-@+!:]+/, "").trim())
    .filter((command) => command !== "");
}

/**
 * THE BASE A UNIT'S RELATIVE PATHS ARE ALSO READ AGAINST: the tool's root when the unit declares a `WorkingDirectory` other than the
 * project's checkout, and nothing otherwise. A unit in tool form (#2974) says `WorkingDirectory=<tool>` and `ExecStart=node src/...`;
 * resolved against the project only, it names no file, falls out of `unitsSpendingGh`'s population, and a unit that spends a rate limit is
 * no longer checked for whose. The project-relative answer stays first, so a unit in the old form is read exactly as it was.
 * @param unitText @param {string} [repoRoot] @returns {string | undefined}
 */
function toolBaseOf(unitText: string, repoRoot: string = REPO_ROOT): string | undefined {
  const declared = logicalLines(unitText).map((line) => /^WorkingDirectory\s*=\s*(\/\S*)$/.exec(line)?.[1]).filter(Boolean).at(-1);
  return declared !== undefined && declared !== repoRoot ? TOOL_ROOT : undefined;
}

/**
 * A unit's LOGICAL lines: a trailing backslash continues onto the next line (systemd joins them with a
 * space), and a `#` or `;` line is a comment, so a commented-out declaration is not one.
 * @param unitText @returns {string[]}
 */
export function logicalLines(unitText: string | null | undefined): string[] {
  let pending = "";
  const joined = String(unitText ?? "").split("\n").map((raw) => {
    const line = (pending + raw).trim();
    pending = line.endsWith("\\") ? `${line.slice(0, -1)} ` : "";
    return pending === "" ? line : "";
  });
  const lines = joined.filter((line) => line !== "" && !/^[#;]/.test(line));
  return pending.trim() === "" ? lines : [...lines, pending.trim()];
}

/**
 * A file's text, or null when it cannot be read -- which is NOT the empty string. Two unreadable files
 * would otherwise compare equal and report a drifted host as current.
 * @param path @param {typeof readFileSync} read @returns {string | null}
 */
export function textOf(path: string, read: typeof readFileSync): string | null {
  try {
    return String(read(path));
  } catch {
    return null;
  }
}
