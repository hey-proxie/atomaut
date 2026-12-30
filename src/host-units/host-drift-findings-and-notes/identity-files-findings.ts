/**
 * The files this repository owns on the host for the identity policy: the routing wrapper, the atomaut launcher, the seat wrapper and the workers README, each compared with the copy on the host.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { homeHostConfig } from "../../host/host-config.ts";
import { doesRunAnotherCopy } from "../../install/shell-command/shell-command/launcher-target.ts";
import { installedToolLink, toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import { activeCodeHost } from "../../plugins/active.ts";
import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import { binDirectory, leadsDirectory, leadsListText, shippedContext, shippedScriptText, textOf, workersDirectory } from "../shipped-unit-texts-and-declarations.ts";
import { credentialHelperDrift } from "./git-identity-notes.ts";
import type { AccountTextInput, CopyMismatchInput, HostIdentityDependencies, OwnedIdentityDependencies, SeatWrapperDependencies, WrapperOfOptions } from "./identity-files-findings.types.ts";
import type { Finding, OwnedIdentityFile } from "./index.types.ts";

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

/** The wrapper of the activated code host, for a caller that cannot go on without one: refused by name when the code host installs none. */
export function requiredWrapper(): CodeHostWrapper {
  const wrapper = wrapperOf();
  if (wrapper === null) throw new Error("the code host installs no routing wrapper, so there is none to write");
  return wrapper;
}

/**
 * THE ROUTING WRAPPER IS THE CODE HOST PLUGIN'S (A11-160): the text, the install target and the rules about writing it are asked of the wrapper of the code host this process activated, or of `deps.wrapper`
 * (a test's). `null` is a code host that installs none, which this host then owns no `gh` file for.
 * @param options the optional settings, the wrapper among them
 * @param options.wrapper the code host's routing wrapper, used instead of the active one
 */
export function wrapperOf({ wrapper }: WrapperOfOptions = {}): CodeHostWrapper | null {
  return wrapper ?? activeCodeHost().wrapper ?? null;
}

/**
 * The host's identity files against the repository's: NOT INSTALLED, DIVERGED, or the credential helper
 * pointing somewhere other than the wrapper.
 *
 * **ONE FINDING PER FILE, AND `host:install` FIXES EVERY ONE.** Unlike `supersededHostScripts`, these are
 * files the remedy writes, so the shared remedy line is honest for them.
 * The identity files are copies, not symlinks: `gh` is on every agent's PATH, and a link into a working tree that may be mid-rebase would break it for the whole org.
 * @param dependencies the host, the shipped files and the readers they are compared through
 */
export function hostIdentityDrift(dependencies: HostIdentityDependencies = {}): Finding[] {
  const { read = readFileSync } = dependencies;
  const files = ownedIdentityFiles(dependencies).flatMap((owned) => identityFileDrift(owned, read));
  return [...files, ...credentialHelperDrift(dependencies)];
}

function identityFileDrift({ label, target, expected }: OwnedIdentityFile, read: typeof readFileSync): Finding[] {
  if (expected === null) {
    return [{ unit: target, problem: "SHIPPED COPY UNREADABLE",
      detail: `the repository's ${label} could not be read, so this host cannot be compared to it.` }];
  }
  const installed = textOf(target, read);
  if (installed === expected) return [];
  return [copyMismatchFinding({ label, target, installed })];
}

function copyMismatchFinding({ label, target, installed }: CopyMismatchInput): Finding {
  return { unit: target, problem: installed === null ? "NOT INSTALLED" : "DIVERGED",
    detail: installed === null
      ? `the repository ships ${label} and this host has no copy at ${target}.`
      : `the installed ${label} is not byte-identical to the one this repository ships. The shipped copy `
        + "is the reviewed one (#2332); `host:install` overwrites the installed one with it, so read the "
        + "diff first if somebody edited the host copy by hand and the change is one to keep." };
}

/**
 * The files this repository owns on the host for the identity policy, each with the text it must hold.
 * `expected` is `null` when the shipped source cannot be read, which is NOT the empty string.
 * @param dependencies the host, the folders and the shipped files the identity files are taken from
 */
export function ownedIdentityFiles(dependencies: OwnedIdentityDependencies = {}): OwnedIdentityFile[] {
  const { scriptDir: scriptDirectory = binDirectory(dependencies), workersDir: workersFolder = workersDirectory(dependencies), leadsDir: leadsFolder = leadsDirectory(dependencies) } = dependencies;
  return [
    ...wrapperFiles(dependencies),
    ...agentOrgLauncher(scriptDirectory, dependencies),
    ...seatWrapperFiles(dependencies),
    ...accountTextFiles({ dependencies, leadsFolder, workersFolder }),
  ];
}

function wrapperFiles(dependencies: OwnedIdentityDependencies): OwnedIdentityFile[] {
  const wrapper = wrapperOf(dependencies);
  return wrapper === null ? [] : [wrapperFile(wrapper, dependencies)];
}

/**
 * The routing wrapper as an owned file: where it is installed (`scriptDir`, the host's bin directory unless a caller moved it) and the text the plugin renders for this host. `expected` is `null` when the
 * plugin's shipped copy cannot be read. THROWS what the render refuses (a placeholder no value fills).
 * @param wrapper the routing wrapper to render and install
 * @param dependencies the host, and the folder the wrapper is installed in
 */
export function wrapperFile(wrapper: CodeHostWrapper, dependencies: OwnedIdentityDependencies = {}): OwnedIdentityFile {
  const { scriptDir: scriptDirectory = binDirectory(dependencies) } = dependencies;
  const { mode, expected } = wrapper.file(wrapperInputsOf(dependencies.host ?? homeHostConfig()));
  return { label: "gh", target: join(scriptDirectory, "gh"), mode, expected };
}

function accountTextFiles({ dependencies, leadsFolder, workersFolder }: AccountTextInput): OwnedIdentityFile[] {
  return [
    { label: "gh-leads-workspaces.txt", target: join(leadsFolder, "workspaces.txt"),
      mode: 0o644, expected: leadsListText(dependencies) },
    { label: "workers README", target: join(workersFolder, "README.md"), mode: 0o644, expected: WORKERS_README },
  ];
}

/**
 * The `agent-org` command in `binDir` (#3532): the launcher, so a workspace can say `atomaut <cmd>` from any directory with the project holding no copy of the tool. It runs the installed tool's
 * `current` link when this machine has one, else host.json's `tool` checkout. A host that names a `tool` owns it. One that names none owns only a launcher that is known to run another copy than
 * `current`, so a stale one is brought onto `current`, and none is created or taken over otherwise (A11-310).
 * @param scriptDirectory the folder the launcher is installed in
 * @param dependencies the shipped units and the host, as `shippedContext` reads them
 */
function agentOrgLauncher(scriptDirectory: string, dependencies: ShippedDependencies): OwnedIdentityFile[] {
  const { host } = shippedContext(dependencies);
  const environment = dependencies.env ?? process.env;
  const current = installedToolLink(toolDirectory(environment, host().home));
  const target = join(scriptDirectory, "atomaut");
  const read = (path: string): string | null => textOf(path, dependencies.read ?? readFileSync);
  const stale = current !== null && doesRunAnotherCopy(target, current, { home: host().home, env: environment, read });
  if (!stale && host().tool === undefined) return [];
  const moved = stale ? `pointed ${target} at ${current}` : undefined;
  return [{ label: "atomaut launcher", target, mode: 0o755, expected: shippedScriptText("atomaut", dependencies), moved }];
}

/**
 * The seat wrapper as an owned file. OWNED ONLY WHERE THE CALLER MEANT THE REAL HOST: a caller that moved `scriptDir` (a fixture) and named no
 * `seatDir` is not asking about the real home's `~/.opencode/bin`, and owning it would let a test overwrite the wrapper every pane runs.
 * @param dependencies the shipped scripts, and the seat folder when a caller names one
 */
function seatWrapperFiles(dependencies: SeatWrapperDependencies): OwnedIdentityFile[] {
  if (dependencies.seatDir === undefined && dependencies.scriptDir !== undefined) return [];
  const directory = dependencies.seatDir ?? seatWrapperDirectory(dependencies);
  return [{ label: "claude seat wrapper", target: join(directory, "claude"), mode: 0o755, expected: shippedScriptText("claude", dependencies) }];
}

/**
 * Where the `claude` seat wrapper is installed: the first directory on a pane's PATH, which is `~/.opencode/bin` (`~/.zshenv` puts it ahead of
 * `~/.local/bin`). NOT `binDir`: `~/.local/bin/claude` is a symlink into `~/.local/share/claude/versions/<v>` and the CLI's self-update rewrites
 * it, so a wrapper installed there is replaced by the next update, and the wrapper execs that symlink to follow one.
 * @param dependencies @returns {string}
 */
export function seatWrapperDirectory(dependencies: ShippedDependencies): string {
  return join((dependencies.host ?? homeHostConfig()).home, ".opencode", "bin");
}
