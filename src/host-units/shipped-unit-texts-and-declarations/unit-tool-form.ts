import { HostConfigRefusalError } from "../../host/host-config.ts";
import type { AddedDeclarationsInput, OtherToolFormInput, ToolFormOptions } from "./unit-tool-form.types.ts";

/**
 * The installed form of a unit when the host names a tool: the lines that run the tool from its own checkout, and the host file and repository each service is told.
 */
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
 * `WorkingDirectory` is handled for all of them, below.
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
 * @param given the tool, checkout, settings, repo and agentHome the form is built from
 * @param given.tool the directory the tool runs from
 * @param given.checkout the project's checkout
 * @param given.settings the project's settings root, where its declaration is
 * @param given.repo the repository the unit asks gh about, or null
 * @param given.agentHome the atomaut home the unit keeps a person's permission in
 */
export function toolForm(shipped: string, rendered: string, { tool, checkout, settings = checkout, repo: repository, agentHome = "%h/.atomaut" }: ToolFormOptions) {
  const body = otherToolForm(shipped, rendered, { tool, checkout, settings, agentHome });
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
    throw new HostConfigRefusalError(anchor.source, `matches ${found.length} lines of the unit it renders, not one; decision 3's tool form cannot be placed`, { source: "the unit template" });
  }
  return text.replace(anchor, () => line);
}
