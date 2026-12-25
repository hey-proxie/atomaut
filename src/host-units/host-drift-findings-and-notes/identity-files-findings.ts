/**
 * The files this repository owns on the host for the identity policy: the routing wrapper, the atomaut launcher, the seat wrapper and the workers README, each compared with the copy on the host.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activeCodeHost } from "../../plugins/active.ts";
import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import { doesRunAnotherCopy } from "../../install/shell-command/shell-command.ts";
import { installedToolLink, toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import { wrapperInputsOf } from "../../plugins/host-place.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { binDirectory, leadsDirectory, leadsListText, shippedContext, shippedScriptText, textOf, workersDirectory } from "../shipped-unit-texts-and-declarations.ts";
import type { ShippedDeps } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding, OwnedIdentityFile } from "./finding-types.ts";
import { credentialHelperDrift, defaultGitConfig } from "./git-identity-notes.ts";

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
 * @param deps the optional settings, the wrapper among them
 * @param deps.wrapper the code host's routing wrapper, used instead of the active one
 */
export function wrapperOf({ wrapper }: { wrapper?: CodeHostWrapper } = {}): CodeHostWrapper | null {
  return wrapper ?? activeCodeHost().wrapper ?? null;
}

/**
 * The routing wrapper as an owned file: where it is installed (`scriptDir`, the host's bin directory unless a caller moved it) and the text the plugin renders for this host. `expected` is `null` when the
 * plugin's shipped copy cannot be read. THROWS what the render refuses (a placeholder no value fills).
 * @param wrapper the routing wrapper to render and install
 * @param deps the host, and the folder the wrapper is installed in
 */
export function wrapperFile(wrapper: CodeHostWrapper, deps: Parameters<typeof ownedIdentityFiles>[0] = {}): { label: string; target: string; mode: number; expected: string | null; } {
  const { scriptDir = binDirectory(deps) } = deps;
  const { mode, expected } = wrapper.file(wrapperInputsOf(deps.host ?? homeHostConfig()));
  return { label: "gh", target: join(scriptDir, "gh"), mode, expected };
}

/**
 * The host's identity files against the repository's: NOT INSTALLED, DIVERGED, or the credential helper
 * pointing somewhere other than the wrapper.
 *
 * **ONE FINDING PER FILE, AND `host:install` FIXES EVERY ONE.** Unlike `supersededHostScripts`, these are
 * files the remedy writes, so the shared remedy line is honest for them.
 * The identity files are copies, not symlinks: `gh` is on every agent's PATH, and a link into a working tree that may be mid-rebase would break it for the whole org.
 * @param deps the host, the shipped files and the readers they are compared through
 */
export function hostIdentityDrift(deps: Parameters<typeof ownedIdentityFiles>[0] & {
    gitConfigPath?: string;
    gitConfig?: typeof defaultGitConfig;
} = {}): Finding[] {
  const { read = readFileSync } = deps;
  const files = ownedIdentityFiles(deps).flatMap((owned) => identityFileDrift(owned, read));
  return [...files, ...credentialHelperDrift(deps)];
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

function copyMismatchFinding({ label, target, installed }: { label: string; target: string; installed: string | null; }): Finding {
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
 * @param deps the host, the folders and the shipped files the identity files are taken from
 */
export function ownedIdentityFiles(deps: ShippedDeps & {
    shippedDir?: string; scriptDir?: string; workersDir?: string; leadsDir?: string; seatDir?: string;
    read?: typeof readFileSync; wrapper?: CodeHostWrapper;
} = {}): OwnedIdentityFile[] {
  const { scriptDir = binDirectory(deps), workersDir = workersDirectory(deps), leadsDir = leadsDirectory(deps) } = deps;
  return [
    ...wrapperFiles(deps),
    ...agentOrgLauncher(scriptDir, deps),
    ...seatWrapperFiles(deps),
    ...accountTextFiles({ deps, leadsDir, workersDir }),
  ];
}

function wrapperFiles(deps: NonNullable<Parameters<typeof ownedIdentityFiles>[0]>): OwnedIdentityFile[] {
  const wrapper = wrapperOf(deps);
  return wrapper === null ? [] : [wrapperFile(wrapper, deps)];
}

function accountTextFiles({ deps, leadsDir, workersDir }: { deps: NonNullable<Parameters<typeof ownedIdentityFiles>[0]>; leadsDir: string; workersDir: string; }): OwnedIdentityFile[] {
  return [
    { label: "gh-leads-workspaces.txt", target: join(leadsDir, "workspaces.txt"),
      mode: 0o644, expected: leadsListText(deps) },
    { label: "workers README", target: join(workersDir, "README.md"), mode: 0o644, expected: WORKERS_README },
  ];
}

/**
 * The `agent-org` command in `binDir` (#3532): the launcher, so a workspace can say `atomaut <cmd>` from any directory with the project holding no copy of the tool. It runs the installed tool's
 * `current` link when this machine has one, else host.json's `tool` checkout. A host that names a `tool` owns it. One that names none owns only a launcher that is known to run another copy than
 * `current`, so a stale one is brought onto `current`, and none is created or taken over otherwise (A11-310).
 * @param scriptDir the folder the launcher is installed in
 * @param deps the shipped units and the host, as `shippedContext` reads them
 */
function agentOrgLauncher(scriptDir: string, deps: ShippedDeps): OwnedIdentityFile[] {
  const { host } = shippedContext(deps);
  const env = deps.env ?? process.env;
  const current = installedToolLink(toolDirectory(env, host().home));
  const target = join(scriptDir, "atomaut");
  const read = (path: string): string | null => textOf(path, deps.read ?? readFileSync);
  const stale = current !== null && doesRunAnotherCopy(target, current, { home: host().home, env, read });
  if (host().tool === undefined && !stale) return [];
  const moved = stale ? `pointed ${target} at ${current}` : undefined;
  return [{ label: "atomaut launcher", target, mode: 0o755, expected: shippedScriptText("atomaut", deps), moved }];
}

/**
 * The seat wrapper as an owned file. OWNED ONLY WHERE THE CALLER MEANT THE REAL HOST: a caller that moved `scriptDir` (a fixture) and named no
 * `seatDir` is not asking about the real home's `~/.opencode/bin`, and owning it would let a test overwrite the wrapper every pane runs.
 * @param deps the shipped scripts, and the seat folder when a caller names one
 */
function seatWrapperFiles(deps: ShippedDeps & { scriptDir?: string; seatDir?: string; }): { label: string; target: string; mode: number; expected: string | null; }[] {
  if (deps.seatDir === undefined && deps.scriptDir !== undefined) return [];
  const dir = deps.seatDir ?? seatWrapperDirectory(deps);
  return [{ label: "claude seat wrapper", target: join(dir, "claude"), mode: 0o755, expected: shippedScriptText("claude", deps) }];
}

/**
 * Where the `claude` seat wrapper is installed: the first directory on a pane's PATH, which is `~/.opencode/bin` (`~/.zshenv` puts it ahead of
 * `~/.local/bin`). NOT `binDir`: `~/.local/bin/claude` is a symlink into `~/.local/share/claude/versions/<v>` and the CLI's self-update rewrites
 * it, so a wrapper installed there is replaced by the next update, and the wrapper execs that symlink to follow one.
 * @param deps @returns {string}
 */
export function seatWrapperDirectory(deps: ShippedDeps): string {
  return join((deps.host ?? homeHostConfig()).home, ".opencode", "bin");
}
