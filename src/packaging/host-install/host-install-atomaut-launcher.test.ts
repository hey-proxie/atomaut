// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches a real `gh`, `herdr` or the network: every host, tool and bin directory is a temp directory, and the programs `host:check` asks are answered by a stand-in.
/**
 * #3532: `host:install` PUTS AN `atomaut` COMMAND IN `binDir`, AND IT RUNS THE TOOL'S CHECKOUT.
 *
 * Measured 2026-10-04T19:35Z at `v0.22.0`: `command -v agent-org` was empty in an agent session and `~/.local/bin` held `gh` and no `agent-org`. The
 * 40 `atomaut <cmd>` aliases in a project's `package.json` worked only because pnpm puts `node_modules/.bin` on the path of `pnpm run`, so removing
 * the dependency would leave every brief that says `atomaut <cmd>` with nothing to run.
 *
 *  1. `hostIdentityInstall` writes an executable `atomaut` into `binDir` whose bytes are the rendered shipped launcher. READ AGAINST the owned
 *     list, which on the unchanged tool has no such entry: that is the positive control, and the host with no `tool` is the other branch.
 *  Points 1 and 3 are here and start no program; 2 and 4 run the launcher, and are in `host-install-atomaut-launcher.e2e.test.ts`.
 *  2. The installed launcher, RUN as a child process from a scratch directory, executes THE `tool` THE HOST NAMES, with its arguments and its exit
 *     code. The control is a launcher rendered for a different checkout, which the same reader must tell apart.
 *  3. `host:check` (`hostUnitDrift`) reports it NOT INSTALLED when absent and DIVERGED when edited, by its path, and nothing when it is current.
 *  4. From a linked worktree the launcher and the project's own bin resolve the same project root, and this says WHICH rule each one answered by.
 *
 * The import of `../host-units-project.ts` comes first, since it makes a fixture project the tool's before `host-units.ts` resolves one.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UnitFinding } from "./host-install-atomaut-launcher.types.ts";
import { TOOL_ROOT } from "../host-units-project.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { identityStandIn } from "../host-units/git-config.test.support.ts";
import { matchedCodex } from "../host-units/host-units-fixture.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { installInto, scratch, stubTool, where } from "./host-install-atomaut-launcher.test.support.ts";

const { hostIdentityDrift, ownedIdentityFiles } = await import("../../host-units/host-drift-findings-and-notes.ts");
const { hostUnitDrift } = await import("../../host-units.ts");
const { shippedScriptText } = await import("../../host-units/shipped-unit-texts-and-declarations.ts");

const NO_SYSTEMD_USER_LINES = "LANG=C\n";

/** Answers `asked` with what `host:check` reads beside the launcher: no release tag to hold, and a `codex` whose CLI and daemon are one build. */
const hostStandIn: StandIn = (asked) => {
  if (asked.file === "codex") return { stdout: matchedCodex(asked.file, asked.args) };
  return asked.file === "git" && asked.args.join(" ") === "tag --list" ? { stdout: "" } : identityStandIn(asked);
};

after(standInForFile(hostStandIn));

test("1. `host:install` writes an executable atomaut into binDir whose bytes are the rendered shipped launcher", () => {
  const tool = stubTool("tool-a");
  const { launcher, deps } = installInto(tool);
  const rendered = shippedScriptText("atomaut", deps as never);
  assert.ok(rendered !== null && rendered.includes(tool) && !rendered.includes("@@"), "the shipped launcher renders with the host's tool and no placeholder left");
  assert.equal(readFileSync(launcher, "utf8"), rendered);
  assert.ok((statSync(launcher).mode & 0o111) === 0o111, "executable by everyone who has it on PATH");
});

test("1. the positive control: the owned list HAS the launcher for a host with a tool and has NONE for a host without one", () => {
  const binDirectory = scratch();
  const withTool = ownedIdentityFiles(where(binDirectory, scratch()) as never).map((f) => f.label);
  const without = ownedIdentityFiles(where(binDirectory) as never).map((f) => f.label);
  assert.ok(withTool.includes("atomaut launcher"), `the launcher is owned on a host that names a tool: ${withTool}`);
  assert.deepEqual(without.filter((label) => /atomaut/.test(label)), [], "a host with no tool has no checkout to launch, so it owns no launcher");
  assert.ok(without.includes("gh"), "and the list is the same list otherwise: the control reads the gh wrapper in both");
});

/**
 * `host:check`'s own drift, with systemd stubbed and the fixture project's shipped directory, narrowed to the launcher's path.
 * @param dependencies the install's environment, as `where` gives it
 * @param launcher the path of the launcher whose findings are kept
 */
function launcherFindings(dependencies: ReturnType<typeof where>, launcher: string) {
  const asked = { ...dependencies, systemctl: () => NO_SYSTEMD_USER_LINES, shippedDir: join(TOOL_ROOT, "host") };
  return (hostUnitDrift(asked as never) as UnitFinding[]).filter((d) => d.unit === launcher);
}

test("3. an absent launcher is NOT INSTALLED, an edited one DIVERGED, an installed one neither, each by its path", () => {
  const { binDir, launcher, deps } = installInto(stubTool("tool-a"));
  assert.deepEqual(launcherFindings(deps, launcher), [], "the installed one is current");
  writeFileSync(launcher, `${readFileSync(launcher, "utf8")}# edited by hand\n`);
  assert.deepEqual(launcherFindings(deps, launcher).map((d) => d.problem), ["DIVERGED"]);
  rmSync(launcher);
  assert.deepEqual(launcherFindings(deps, launcher).map((d) => d.problem), ["NOT INSTALLED"]);
  assert.ok(!existsSync(join(binDir, "atomaut")));
  assert.deepEqual(hostIdentityDrift(deps as never).filter((d: UnitFinding) => d.unit === launcher).length, 1, "and the identity drift alone names it too");
});
