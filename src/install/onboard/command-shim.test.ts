import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { OnboardDependencies } from "../onboard.ts";
import { onboard } from "../onboard.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import { shimTextFor } from "../shell-command/launcher.ts";
import { readShellCommand, realShellDependencies } from "../shell-command/shell-command.ts";
import { shellContext } from "../shell-command/shell-command/context.ts";
import { judgeShellCommand } from "../shell-command/shell-command/verdict.ts";
import type { CopyComparison } from "../tool-copy/index.types.ts";
import type { CommandWorldOptions } from "./command-shim.types.ts";
import { KEY, NO_PROMPTS, onboardWorld, options } from "./onboard-world-fixture.ts";

/**
 * An installed tool at v0.304.1 in the fake home, and a shell that answers `type atomaut` from what the home holds: the alias in `.zshrc` while it is live, else the file in `~/.local/bin`.
 * @param worldOptions the world's settings
 * @param worldOptions.host the host file to write, when it holds any key
 * @param worldOptions.over replaces the fake onboard's deps, field by field
 */
function commandWorld(worldOptions: CommandWorldOptions = {}) {
  const { host = {}, over = {} } = worldOptions;
  const base = onboardWorld({ platform: "linux", ...over });
  const tool = join(base.home, ".atomaut", "tool");
  mkdirSync(join(tool, "versions", "v0.304.1", "src"), { recursive: true });
  writeFileSync(join(tool, "versions", "v0.304.1", "src", "bin.ts"), "");
  symlinkSync("versions/v0.304.1", join(tool, "current"));
  if (Object.keys(host).length > 0) writeFileSync(join(base.home, ".atomaut", "host.json"), JSON.stringify(host));
  const shim = join(base.home, ".local", "bin", "atomaut");
  const zshrc = join(base.home, ".zshrc");
  const type = (): string | null => {
    const rc = existsSync(zshrc) ? readFileSync(zshrc, "utf8") : "";
    const alias = /^alias atomaut='(.*)'$/m.exec(rc);
    if (alias !== null) return `atomaut is an alias for ${alias[1]}\n`;
    return existsSync(shim) ? `atomaut is ${shim}\n` : "atomaut not found\n";
  };
  const shell = { ...realShellDependencies({ SHELL: "/bin/zsh" }, base.home, tool), type, compare: (root: string): CopyComparison => (root === join(tool, "current") ? { kind: "installed" } : { kind: "older", copy: "v0.276.0", installed: "v0.304.1" }) };
  const context = shellContext({}, base.home, null);
  const doctorRow = async () => [judgeShellCommand(readShellCommand(shell), context)];
  base.stored.set("keychain:agent-org-linear", KEY);
  const run = (over: Partial<OnboardDependencies>) => onboard(options({ repos: [`netbox=${base.repo}`], keychain: "agent-org-linear", start: false }), { ...base.deps, shell, ...over });
  return { ...base, tool, shim, zshrc, shell, doctorRow, run };
}

const ALIAS = "alias atomaut='node ~/old/agent-org/src/bin.ts'\n";

test("A11-285: on a host that declares no project, onboard writes the shim and runs the check before the doctor pass", async () => {
  const world = commandWorld();
  const seen: string[] = [];
  const diagnoseSeen = async () => { seen.push(existsSync(world.shim) ? "shim there" : "no shim"); return world.doctorRow(); };
  await world.run({ diagnose: diagnoseSeen });
  assert.deepEqual(seen, ["no shim", "shim there"], "the reading onboard reports is made with the shim written; the one before it only asks what to create (HEY-8)");
  assert.equal(readFileSync(world.shim, "utf8"), shimTextFor(world.tool));
  assert.equal(statSync(world.shim).mode & 0o777, 0o755);
  assert.ok(world.printed.some((line) => line.includes("The atomaut command installed")), world.printed.join("\n"));
  assert.ok(world.printed.includes("atomaut is set up on this machine."));
});

test("A11-285: unattended, onboard replaces an alias to an old checkout without asking, says so, and keeps the file", async () => {
  const world = commandWorld();
  writeFileSync(world.zshrc, `export A=1\n${ALIAS}`);
  await world.run({ interactive: false, diagnose: world.doctorRow });
  assert.equal(readFileSync(world.zshrc, "utf8").includes("\n# alias atomaut='node ~/old/agent-org/src/bin.ts'\n"), true);
  assert.equal(readdirSync(world.home).filter((name) => name.startsWith(".zshrc.before-atomaut-")).length, 1);
  assert.ok(world.printed.some((line) => line.includes("atomaut command: commented out ~/.zshrc:2")), world.printed.join("\n"));
  assert.ok(world.printed.includes("atomaut is set up on this machine."), world.printed.join("\n"));
});

test("A11-285: at a terminal onboard asks first; a no leaves the alias, and onboard ends not fully set up", async () => {
  const asked: string[] = [];
  const prompts: Prompts = { ...NO_PROMPTS, confirm: async ({ message }) => { asked.push(message); return false; } };
  const world = commandWorld({ over: { interactive: true, prompts } });
  writeFileSync(world.zshrc, ALIAS);
  await world.run({ diagnose: world.doctorRow });
  assert.deepEqual(asked, ["Answer a short interview about what netbox prefers, for planners, workers and reviewers to read? Every question can be skipped.",
    "Replace it with the installed command? A backup is kept."]);
  assert.equal(readFileSync(world.zshrc, "utf8"), ALIAS);
  assert.ok(world.printed.includes("atomaut is not fully set up: 1 step above needs fixing."), world.printed.join("\n"));
});

test("A11-285: an alias onboard cannot fix ends it not fully set up, with one ✗ for the command and its doctor row pointing at it", async () => {
  const world = commandWorld();
  writeFileSync(join(world.home, "elsewhere"), ALIAS);
  const shell = { ...world.shell, type: () => "atomaut is an alias for node ~/old/agent-org/src/bin.ts\n" };
  const printed = world.printed;
  await world.run({ shell, diagnose: async () => [judgeShellCommand(readShellCommand(shell), shellContext({}, world.home, null))] });
  assert.equal(printed.filter((line) => line.startsWith("  ✗ atomaut command:")).length, 2, "the ✗ and the doctor row's pointer to it");
  assert.ok(printed.some((line) => line.includes("I could not find where `atomaut` is defined")), printed.join("\n"));
  assert.ok(printed.includes("atomaut is not fully set up: 1 step above needs fixing."), printed.join("\n"));
  assert.ok(!printed.includes("atomaut is set up on this machine."));
});

test("A11-285: on an org host, whose launcher host:install owns, onboard writes none; and with no installed tool it writes none either", async () => {
  const org = commandWorld({ host: { primary: "p", projects: [] } });
  await org.run({ diagnose: async () => [] });
  assert.equal(existsSync(org.shim), false, "an org host's launcher is host:install's");
  const bare = onboardWorld({ platform: "linux" });
  bare.stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${bare.repo}`], keychain: "agent-org-linear", start: false }), { ...bare.deps, diagnose: async () => [] });
  assert.equal(existsSync(join(bare.home, ".local", "bin", "agent-org")), false, "no current link, so a shim would run nothing");
});
