import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "./lib/git-env.ts";

const made: string[] = [];
test.after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `hey-2-${name}-`)));
  made.push(dir);
  return dir;
};
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const TOOL_SRC = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PROJECT = join(TOOL_SRC, "packaging/fixtures/project-tree");

/** What a fresh process, started with `AGENT_ORG_HOST` naming `host`, resolves: its two folders, the declaration, the lanes, `primary:update`'s checkout and the role briefs. */
function resolvedByProcess(host: string) {
  const script = `const config = await import(${JSON.stringify(join(TOOL_SRC, "project-config.ts"))});
    const { loadLanes } = await import(${JSON.stringify(join(TOOL_SRC, "lane-ownership.ts"))});
    const { PRIMARY_CHECKOUT } = await import(${JSON.stringify(join(TOOL_SRC, "update-primary.ts"))});
    const { roleBriefPath } = await import(${JSON.stringify(join(TOOL_SRC, "project-roles.ts"))});
    console.log(JSON.stringify({ checkout: config.HOME_CHECKOUT, settings: config.HOME_SETTINGS, repo: config.homeProjectDeclaration().repo,
      lanes: loadLanes()?.lanes.length ?? null, primaryUpdate: PRIMARY_CHECKOUT, engineerBrief: roleBriefPath("engineer.md").absolute }));`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, AGENT_ORG_HOST: host } }));
}

test("HEY-2 END TO END: the fixture project split into a settings folder and a checkout, as atomaut's is, runs in a fresh process: settings from one folder, repository files and git from the other", () => {
  const settings = scratch("e2e-settings");
  const checkout = scratch("e2e-checkout");
  cpSync(FIXTURE_PROJECT, checkout, { recursive: true });
  renameSync(join(checkout, ".agent-org"), join(settings, ".agent-org"));
  rmSync(join(settings, ".agent-org/host.json"));
  execFileSync("git", ["init", "-q"], { cwd: checkout, env: sandboxGitEnv() });
  const fixtureHost = JSON.parse(readFileSync(join(FIXTURE_PROJECT, ".agent-org/host.json"), "utf8"));
  const host = join(scratch("e2e-host"), "host.json");
  write(host, JSON.stringify({ ...fixtureHost, projects: [{ id: fixtureHost.primary, checkout, settings }] }));

  const resolved = resolvedByProcess(host);

  assert.deepEqual({ ...resolved, lanes: resolved.lanes > 0 }, { checkout, settings, repo: "a11ign/a11ign", lanes: true, primaryUpdate: checkout,
    engineerBrief: join(settings, ".agent-org/roles/engineer.md") }, "the declaration and roles from the settings folder, `docs/lane-ownership.json` and `primary:update` in the checkout");
  const together = join(scratch("e2e-together"), "host.json");
  write(together, JSON.stringify({ ...fixtureHost, projects: [{ id: fixtureHost.primary, checkout }] }));
  assert.throws(() => resolvedByProcess(together), /\.agent-org\/project\.json/, "CONTROL: the same host with no `settings` looks for the declaration in the checkout, which holds none");
});
