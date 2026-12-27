import { COMMANDS, FIXED_ARGS, fixedArgumentsBefore, MODES } from "../../commands.ts";
import { HostConfigRefusal } from "../../host/host-config.ts";
import type { BeforeTick } from "./index.types.ts";
import type { AddedDeclarationsInput, OtherToolFormInput, ToolFormOptions, WorkTickEdit } from "./unit-tool-form.types.ts";

/**
 * The installed form of a unit when the host names a tool: the lines that run the tool from its own checkout, the host file and repository each service is told, and the one work-tick update step.
 */
/** How a `beforeTick` names one of the TOOL's own commands (`bin.ts`'s table) instead of a program of the project's. */
const TOOL_COMMAND_WORD = "atomaut";

/**
 * A declared `beforeTick` split into words, the ONE way both questions below read it: `parseBeforeTick` accepts any command whose
 * `trim()` is unchanged, so a tab or a run of spaces between the words is a declaration it let through, and a split on a single
 * space would read `atomaut<TAB>primary:update` as one word that is not the tool's and leave the project's pinned copy running.
 * @param command @returns {string[]}
 */
const commandWords = (command: string): string[] => command.split(/\s+/);

/** @param command @returns {boolean} */
export const isToolCommand = (command: string): boolean => commandWords(command)[0] === TOOL_COMMAND_WORD;

/** The template whose three lines change when `host.json` names a `tool` (ADR 0040, decision 3; #2793). */
export const WORK_TICK_TEMPLATE = "work-tick.service.in";

/** The tool checkout's own update command, run from its `WorkingDirectory`: the analogue of `pnpm run primary:update`. */
export const TOOL_UPDATE_EXEC = "%h/.local/bin/node --import=./src/lib/crash-exit.ts src/update-tool.ts";

/** The variable a tool run from its own checkout reads to find the host's declaration, and from it the project (`project-config.ts`'s `HOST_ENV`). */
export const HOST_ENV = "ATOMAUT_HOST";

/**
 * THE REPOSITORY EVERY AMBIENT `gh` CALL ASKS ABOUT, stated by the unit because the tool no longer runs inside the project (#2974, measured
 * 2026-10-02 15:01Z on the first tick after the cut). `gh` without `--repo` reads the repository of its working directory, and the tool's
 * is now `agent-org`: the gate printed 1 order where the same gate from the project's directory printed 12, and `label list` found no
 * `answer:` label at all. `GH_REPO` is what `gh` itself honours, it is inherited by every child the tick spawns, and a call that scopes to
 * another repository (`defaultRun`'s own `GH_REPO`) overrides it, so the one line aims every read at the project and breaks no scoped one.
 */
const GH_REPO_ENV = "GH_REPO";

/**
 * THE OTHER SHIPPED SERVICES' TOOL FORM (#2974: cut-over 3 of 6, "every unit the tool ships names the `agent-org` checkout and no
 * `packages/agent-org` path"): template -> the anchored lines that change. Each is a one-line pattern that must match exactly once, and
 * `$CHECKOUT` stands for the primary project's checkout in the replacement, because `prune-worktrees.ts` takes the repository it
 * prunes as an argument (its cwd is now the tool's, not the project's) and the board dispatcher reads `$ATOMAUT_PROJECT`.
 * `WorkingDirectory` is handled for all of them, below; the work-tick unit has its own function (`workTickToolForm`).
 * The chairman pair runs the tool's own checkout, not the project's pinned copy, so the host does not run two versions of the tool.
 * @type {Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>>}
 */
const OTHER_TOOL_FORMS: Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>> = Object.freeze({
  "worktree-prune.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run worktrees:prune -- --apply$/m, "ExecStart=%h/.local/bin/node src/prune-worktrees.ts --apply $CHECKOUT"],
  ],
  "board-report.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/board-report-dispatch\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/board-report-dispatch.sh"],
  ],
  "trace-weekly.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/trace-weekly-post\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/trace-weekly-post.sh"],
  ],
  "manager-spend-post.service.in": [
    [/^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/manager-spend-post\.sh$/m,
      "Environment=ATOMAUT_PROJECT=$SETTINGS/.agent-org/project.json\nExecStart=/usr/bin/bash plugins/github/host/manager-spend-post.sh"],
  ],
  "tmp-prune.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/prune-tmp\.ts --apply --timer$/m, "ExecStart=%h/.local/bin/node src/prune-tmp.ts --apply --timer"],
  ],
  "compile-cache-prune.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/compile-cache\/command\.ts --timer$/m, "Environment=ATOMAUT_HOME=$AGENT_HOME\nExecStart=%h/.local/bin/node src/compile-cache/command.ts --timer"],
  ],
  "trace-publish.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/publish\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/publish.ts"],
  ],
  "trace-ingest.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/freshness\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/freshness.ts"],
  ],
  "chairman-listen.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run messaging:listen$/m, "ExecStart=%h/.local/bin/node src/messaging/listen.ts"],
  ],
  "chairman-watch.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/pnpm run messaging:watch$/m, "ExecStart=%h/.local/bin/node src/messaging/watch.ts"],
  ],
  "trace-publish-serve.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace-publish-serve\.ts$/m, "ExecStart=%h/.local/bin/node src/trace-publish-serve.ts"],
  ],
  "otel-receiver.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/otel-receiver\.ts$/m, "ExecStart=%h/.local/bin/node src/trace/otel-receiver.ts"],
  ],
  "event-receiver.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/event-receiver\.ts /m, "ExecStart=%h/.local/bin/node src/event-receiver.ts "],
  ],
  "event-tunnel.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/event-tunnel\.ts up$/m, "ExecStart=%h/.local/bin/node src/event-tunnel.ts up"],
    [/^ExecStop=-%h\/\.local\/bin\/node packages\/agent-org\/src\/event-tunnel\.ts down$/m, "ExecStop=-%h/.local/bin/node src/event-tunnel.ts down"],
  ],
  "kernel-reboot.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/host-kernel\.ts --reboot$/m, "ExecStart=%h/.local/bin/node src/host-kernel.ts --reboot"],
  ],
  "confidence-post.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m, "ExecStart=%h/.local/bin/node src/decision-confidence-post.ts"],
  ],
  "crash-recover.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/crash-recover\.ts$/m, "ExecStart=%h/.local/bin/node src/crash-recover.ts"],
  ],
  "shadow-window.service.in": [
    [/^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/shadow-window\.ts /m, "ExecStart=%h/.local/bin/node src/shadow-window.ts "],
  ],
});

/**
 * THE UNIT AS IT IS INSTALLED WHEN `host.json` NAMES A `tool`: the template's rendering with decision 3's lines changed. Every service
 * runs from the tool's checkout and is told where the host's declaration is, because the tool resolves its project from that and
 * REFUSES without it, and which repository `gh` asks about (`GH_REPO`), because its working directory is no longer the project's (measured 2026-10-02: `node src/work-gate.ts` from the checkout, with no `ATOMAUT_HOST`, died on
 * `<home>/.agent-org/project.json`). A template this does not know is returned as it rendered: a timer names no path of its own.
 * `settings` is the project's settings root, where its declaration is (its checkout unless the host keeps them apart, HEY-2).
 * `agentHome` is the atomaut home the installer had, for the unit that keeps a person's permission there (HEY-320).
 * @param shipped the template's name
 * @param rendered the unit as it renders for a host with no `tool`
 * @param given the tool, checkout, settings, beforeTicks, repo and agentHome the form is built from
 * @param given.tool the directory the tool runs from
 * @param given.checkout the project's checkout
 * @param given.settings the project's settings root, where its declaration is
 * @param given.beforeTicks the commands each tick runs before it
 * @param given.repo the repository the unit asks gh about, or null
 * @param given.agentHome the atomaut home the unit keeps a person's permission in
 */
export function toolForm(shipped: string, rendered: string, { tool, checkout, settings = checkout, beforeTicks, repo: repository, agentHome = "%h/.atomaut" }: ToolFormOptions) {
  const body = shipped === WORK_TICK_TEMPLATE ? workTickToolForm(rendered, tool, beforeTicks)
    : otherToolForm(shipped, rendered, { tool, checkout, settings, agentHome });
  if (body === rendered) return body;
  const added = addedDeclarations(body, { checkout, repo: repository });
  return added.length === 0 ? body : replaceOnce(body, /^WorkingDirectory=.*$/m, [`WorkingDirectory=${tool}`, ...added].join("\n"));
}

function otherToolForm(shipped: string, rendered: string, { tool, checkout, settings, agentHome }: OtherToolFormInput): string {
  if (!Object.hasOwn(OTHER_TOOL_FORMS, shipped)) return rendered;
  let text = replaceOnce(rendered, /^WorkingDirectory=.*$/m, `WorkingDirectory=${tool}`);
  const forms = OTHER_TOOL_FORMS[shipped];
  for (const [anchor, line] of forms) {
    const filled = line.replaceAll("$SETTINGS", () => settings).replaceAll("$CHECKOUT", () => checkout).replaceAll("$AGENT_HOME", () => agentHome);
    text = replaceOnce(text, anchor, filled);
  }
  return text;
}

function addedDeclarations(body: string, { checkout, repo }: AddedDeclarationsInput): string[] {
  const isDeclared = (variable: string) => new RegExp(`^Environment=${variable}=`, "m").test(body);
  return [
    ...(isDeclared(HOST_ENV) ? [] : [`Environment=${HOST_ENV}=${checkout}/.agent-org/host.json`]),
    ...(repo === undefined || isDeclared(GH_REPO_ENV) ? [] : [`Environment=${GH_REPO_ENV}=${repo}`]),
  ];
}

/**
 * @param text the unit text to change
 * @param anchor the one line to find, as a multiline pattern
 * @param line the text that replaces it
 */
function replaceOnce(text: string, anchor: RegExp, line: string) {
  const found = text.match(new RegExp(anchor.source, "gm")) ?? [];
  if (found.length !== 1) {
    throw new HostConfigRefusal(anchor.source, `matches ${found.length} lines of the unit it renders, not one; decision 3's tool form cannot be placed`, { source: "the unit template" });
  }
  return text.replace(anchor, () => line);
}

/** The lines of the work-tick unit's tool form that update the tool's checkout: two comment lines and the `update-tool` step. */
const WORK_TICK_UPDATE_STEP = [
  "# TOOL FORM (ADR 0040, decision 3; #2793): the tool runs from its own checkout, so the update above is of THAT checkout, and each",
  "# project's declared `beforeTick` follows, run in the project's checkout, so the project keeps moving as its primary always did.",
  `ExecStartPre=-${TOOL_UPDATE_EXEC}`,
].join("\n");

/** What the work-tick unit says in place of {@link WORK_TICK_UPDATE_STEP} when it runs from the installed release. */
const WORK_TICK_INSTALLED_NOTE = "# TOOL FORM (HEY-110): the tool runs from the installed release (`current`), a version folder and not a git checkout, so there is no update step here; each project's declared `beforeTick` follows.";

/**
 * The work-tick unit's tool form WITHOUT its `update-tool` step, for a tool that is the installed `current` link: `update-tool` pulls a git checkout, and a version folder is not one, so the
 * step would fail on every tick (its `-` keeps the tick running, and nobody would read the failure). It stays for a checkout. Refuses an `installed` text (the unit as `workTickToolForm` returned
 * it) that does not hold the step exactly once, as `replaceOnce` does.
 */
export function withoutWorkTickUpdate(installed: string): string {
  const found = installed.split(WORK_TICK_UPDATE_STEP).length - 1;
  if (found !== 1) {
    throw new HostConfigRefusal("work-tick update step", `matches ${found} places of the unit it renders, not one; the installed release's form of the work tick cannot be placed`, { source: "the unit template" });
  }
  return installed.replace(WORK_TICK_UPDATE_STEP, () => WORK_TICK_INSTALLED_NOTE);
}

/**
 * DECISION 3'S FORM OF THE `work-tick` UNIT: exactly three lines change, and nothing else in the text does. `WorkingDirectory` becomes
 * the tool's path, `ExecStart` loses its `packages/agent-org/` prefix, and the one `ExecStartPre` becomes the tool's update followed
 * by each project's declared `beforeTick`, run IN that project's checkout (`env -C`, since a unit cannot set a directory per line).
 * Each keeps the leading `-` the line it replaces had: a failed update must not stop the tick.
 *
 * DONE ON THE RENDERED TEXT, BY ANCHOR, and not as more placeholders, because a host without `tool` must render today's bytes
 * (`host:check` compares them) and a template that gained a placeholder would have changed the file those bytes come from. An anchor
 * that does not match exactly once REFUSES: a template edited out from under this function is a defect to hear about, not a unit
 * that quietly stayed in the old form.
 *
 * THESE THREE LINES ARE NOT SUFFICIENT ON THEIR OWN (#2974, found before the cut by running the tool from its own checkout): a tool
 * that lives in `<tool>/src` resolves its project from `$ATOMAUT_HOST` and REFUSES without it, so `toolForm` adds that variable.
 * @param rendered the unit as it renders for a host with no `tool`
 * @param tool the directory the tool runs from
 * @param beforeTicks the commands each tick runs before it
 */
export function workTickToolForm(rendered: string, tool: string, beforeTicks: BeforeTick[]) {
  let text = rendered;
  for (const [anchor, line] of workTickEdits(tool, beforeTicks)) text = replaceOnce(text, anchor, line);
  return text;
}

/**
 * The edits that turn the work tick's installed form into the tool's: its directory, its steps before a tick, and its entry point.
 * @param tool the directory the tool runs from
 * @param beforeTicks the commands each tick runs before it
 */
function workTickEdits(tool: string, beforeTicks: BeforeTick[]): WorkTickEdit[] {
  const steps = [
    WORK_TICK_UPDATE_STEP,
    ...beforeTicks.map(({ checkout, command }) => `ExecStartPre=-/usr/bin/env -C ${checkout} ${beforeTickCommand(tool, command)}`),
  ];
  return [
    [/^WorkingDirectory=.*$/m, `WorkingDirectory=${tool}`],
    [/^ExecStartPre=.*$/m, steps.join("\n")],
    [/^ExecStart=%h\/\.local\/bin\/node --import=\.\/packages\/agent-org\/src\/lib\/crash-exit\.ts packages\/agent-org\/src\/work-tick\.ts$/m, "ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts"],
  ];
}

/**
 * A `beforeTick` AS THE UNIT RUNS IT. One that names a tool command (`atomaut primary:update`) runs that command's program from the
 * tool checkout, through the same table `bin.ts` reads, and not through the project's `node_modules`: a project's `pnpm run primary:update`
 * is `atomaut primary:update` from the copy its lockfile pins, a second version of the tool running on every tick (#3464). Any other
 * command is the project's own and is run as written. An unknown tool command REFUSES, since a unit that quietly ran nothing would leave
 * the checkout it was declared to move stale. The program is named by absolute path, and `node` is the host Node that strips types (#4388), because the command runs in the PROJECT's checkout (`env -C`), not the tool's.
 * @param tool the directory the tool runs from
 * @param command the beforeTick as the project declares it
 */
function beforeTickCommand(tool: string, command: string) {
  if (!isToolCommand(command)) return command;
  const [, name = "", ...arguments_] = commandWords(command);
  if (!Object.hasOwn(COMMANDS, name)) {
    throw new HostConfigRefusal("beforeTick", `\`${command}\` names \`${name}\`, which is not one of the tool's commands`, { source: "the project's declaration" });
  }
  const fixed = fixedArgumentsBefore(arguments_[0], FIXED_ARGS[name], MODES[name]);
  return ["%h/.local/bin/node", `${tool}/src/${(COMMANDS as Record<string, string>)[name]}`, ...fixed, ...arguments_].join(" ");
}
