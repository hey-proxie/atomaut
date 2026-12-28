import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { HostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { wrapperToolRefusal } from "./wrapper-tool-rule.ts";

/** A release folder, a `current` link to it, another checkout and a project that holds its own copy of the tool. */
function folders() {
  const root = temporaryDirectory("wrapper-tool-rule-");
  const paths = { release: join(root, "versions", "v1"), current: join(root, "current"), other: join(root, "other"),
    checkout: join(root, "app"), own: join(root, "app", "packages", "agent-org") };
  for (const folder of [paths.release, paths.other, paths.own]) mkdirSync(folder, { recursive: true });
  symlinkSync(paths.release, paths.current, "dir");
  return paths;
}

const judge = (tool: string | undefined, runsFrom: string, checkout: string) => wrapperToolRefusal({
  host: { tool, binDir: "/bin", primary: "app", projects: [{ id: "app", checkout }] } as unknown as HostConfig,
  hostFile: "/etc/host.json", target: "/bin/gh", runsFrom,
})?.message ?? null;

test("HEY-428: the tool the host file names may write when it is the folder that runs, a `current` link included", () => {
  const { release, current, checkout } = folders();
  assert.equal(judge(release, release, checkout), null);
  assert.equal(judge(current, release, checkout), null);
  assert.equal(judge(release, current, checkout), null);
});

test("HEY-428: another checkout is refused, naming the host file, both folders, what `tool` resolves to and the target", () => {
  const { release, current, other, checkout } = folders();
  assert.equal(judge(current, other, checkout), `/etc/host.json: \`tool\` names ${current}, which resolves to ${release}, not the tool this process runs from (${other}), `
    + "so /bin/gh is not written: run the command from the tool the file names, or point `tool` at the installed version with `atomaut tool:check --fix`");
});

test("HEY-428: a tool that is not there is refused, and the message says so", () => {
  const { release, checkout } = folders();
  const gone = join(release, "gone");
  assert.match(judge(gone, release, checkout) ?? "", /`tool` names .*gone, which is not there, not the tool/);
  assert.match(judge(gone, gone, checkout) ?? "", /which is not there/, "two paths that both cannot be resolved are not one tool");
});

const judgeInstall = (tool: string | undefined, runsFrom: string, checkout: string) => wrapperToolRefusal({
  host: { tool, binDir: "/bin", primary: "app", projects: [{ id: "app", checkout }] } as unknown as HostConfig,
  hostFile: "/etc/host.json", target: null, runsFrom,
})?.message ?? null;

test("HEY-480: a refused install says nothing was installed and gives the command of the named tool, links resolved", () => {
  const { release, current, other, checkout } = folders();
  assert.equal(judgeInstall(current, other, checkout), `/etc/host.json: \`tool\` names ${current}, which resolves to ${release}, not the tool this process runs from (${other}), `
    + `so nothing was installed: run \`node ${release}/src/bin.ts host:install\`, or point \`tool\` at the installed version with \`atomaut tool:check --fix\``);
  assert.equal(judgeInstall(release, release, checkout), null);
});

test("HEY-480: a refused install on a host with no `tool` gives the project's own copy, or says to set `tool` when that is not there", () => {
  const { release, own, checkout } = folders();
  assert.ok((judgeInstall(undefined, release, checkout) ?? "").endsWith(`run \`node ${own}/src/bin.ts host:install\`, or set \`tool\` in it to the installed version`));
  assert.match(judgeInstall(undefined, release, join(release, "gone")) ?? "", /so nothing was installed: set `tool` in it to the installed version$/);
});

test("HEY-428: a host that names no `tool` is judged by the project's own copy, which its wrapper would run", () => {
  const { release, own, checkout } = folders();
  assert.equal(judge(undefined, own, checkout), null);
  const refused = judge(undefined, release, checkout) ?? "";
  assert.match(refused, /`tool` is not set, so the wrapper would run .*packages\/agent-org, which resolves to /);
  assert.match(refused, /or set `tool` in it to the installed version$/, "`tool:check` has nothing to check on a host with no `tool`, so it is not offered");
});
