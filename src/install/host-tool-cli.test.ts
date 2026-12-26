// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- files in a home of the test's own; no program, service manager or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { createWrapper } from "../../plugins/github/wrapper.ts";
import { mendTool, reportTool } from "./host-tool-cli-program.ts";
import type { ToolCheckIo } from "./host-tool-cli.types.ts";
import { installedHome } from "./tool-copy/host-tool.test.support.ts";

const wrapper = createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });

/** A host, whose App is `appId`, with a wrapper rendered for the old checkout, beside a launcher, a unit, a timer and an account file. */
function oldHost() {
  const installed = installedHome();
  const { home, checkout, link } = installed;
  const binDirectory = join(home, "bin");
  const hostPath = join(home, "host.json");
  const hostText = `${JSON.stringify({
    schema: 1, home, binDir: binDirectory, primary: "app", projects: [{ id: "app", checkout: join(home, "app") }],
    gh: { workers: join(home, "workers"), leads: join(home, "leads"), leadsHeader: [], leadsWorkspaces: [] },
    github: { identity: { workers: { mode: "github-apps", appId: "1", keyPath: join(home, "key.pem") } } }, tool: checkout,
  }, null, 2)}\n`;
  writeFileSync(hostPath, hostText);
  const gh = join(binDirectory, "gh");
  for (const [path, text] of [[gh, `#!/bin/sh\n# minted by ${checkout}\n`], [join(binDirectory, "atomaut"), "launcher"], [join(home, ".config/systemd/user/a.service"), "unit"], [join(home, ".config/systemd/user/a.timer"), "timer"], [join(home, "workers/README.md"), "account"]]) {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
  const io: ToolCheckIo = { hostPath, link, wrapper: async () => wrapper, now: new Date("2026-12-25T00:00:00Z"), runsFrom: installed.version };
  return { ...installed, io, hostPath, hostText, gh };
}

/** Every file under `folder` with its text, and every link with where it points. */
const snapshot = (folder: string): Record<string, string> => Object.fromEntries(readdirSync(folder).flatMap((name) => entriesOf(join(folder, name))));

/** The files at `path`, itself or everything under it, each with what {@link snapshot} keeps of it. */
function entriesOf(path: string): [string, string][] {
  const stat = lstatSync(path);
  if (stat.isDirectory()) return Object.entries(snapshot(path));
  return [[path, stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, "utf8")]];
}

const changed = (before: Record<string, string>, after: Record<string, string>) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).toSorted(compareCodeUnits);

test("`--fix` sets `tool` to the link and rewrites the gh wrapper, and nothing else (HEY-400)", async () => {
  const { home, io, hostPath, hostText, gh, checkout, link } = oldHost();
  const before = snapshot(home);
  const outcome = await mendTool(io);
  assert.equal(outcome.code, 0, outcome.lines.join("\n"));
  const backup = `${hostPath}.before-repair-2026-12-25T00-00-00-000Z`;
  const kept = changed(before, snapshot(home)).filter((path) => path.startsWith(`${gh}.bak-`));
  assert.equal(snapshot(home)[kept[0] ?? ""], before[gh], "the old wrapper is kept");
  assert.deepEqual(changed(before, snapshot(home)), [gh, ...kept, hostPath, backup].toSorted(compareCodeUnits));
  assert.equal(readFileSync(hostPath, "utf8"), hostText.replace(JSON.stringify(checkout), () => JSON.stringify(link)));
  assert.equal(readFileSync(backup, "utf8"), hostText);
  assert.ok(readFileSync(gh, "utf8").includes(join(link, "plugins/github/app-token.ts")), "the wrapper mints with the link's copy");
});

test("without `--fix` it prints the failing row, exits 1 and writes nothing (HEY-400)", async () => {
  const { home, io } = oldHost();
  const before = snapshot(home);
  const outcome = reportTool(io);
  assert.equal(outcome.code, 1);
  assert.match(outcome.lines.join("\n"), /✗ host file tool: .*\n {4}fix: run `atomaut tool:check --fix`/);
  assert.deepEqual(changed(before, snapshot(home)), []);
});

test("a refused wrapper leaves the host file and the wrapper as they were (HEY-400)", async () => {
  const { home, io } = oldHost();
  const before = snapshot(home);
  await assert.rejects(mendTool({ ...io, wrapper: async () => ({ ...wrapper, refusal: () => "no" }) }), /no, so nothing is written/);
  assert.deepEqual(changed(before, snapshot(home)), []);
});

test("a second run mends a wrapper left behind, and a third changes nothing (HEY-400)", async () => {
  const { home, io, gh } = oldHost();
  await mendTool(io);
  const rendered = readFileSync(gh, "utf8");
  writeFileSync(gh, `${rendered}# stale\n`);
  const before = snapshot(home);
  await mendTool(io);
  assert.deepEqual(changed(before, snapshot(home)).filter((path) => !path.startsWith(`${gh}.bak-`)), [gh]);
  const mended = snapshot(home);
  await mendTool(io);
  assert.deepEqual(changed(mended, snapshot(home)), []);
});

test("with no wrapper installed it changes `tool` and creates none (HEY-400)", async () => {
  const { io, gh, hostPath, link } = oldHost();
  const bare = join(gh, "..", "..", "empty-bin");
  const needle = JSON.stringify(join(gh, ".."));
  writeFileSync(hostPath, readFileSync(hostPath, "utf8").replace(needle, () => JSON.stringify(bare)));
  const outcome = await mendTool(io);
  assert.match(outcome.lines.join("\n"), /there is no gh wrapper at .*does not create one/);
  assert.equal(existsSync(join(bare, "gh")), false);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tool, link);
});

test("a link the host file may not name is not written, on a host with no project either (HEY-400)", async () => {
  const { home, io, hostPath } = oldHost();
  const link = join(home, "with space", "current");
  writeFileSync(hostPath, JSON.stringify({ tool: "/old", tickets: {} }));
  const before = snapshot(home);
  await assert.rejects(mendTool({ ...io, link }), /may not hold a space.*so nothing is written/);
  assert.deepEqual(changed(before, snapshot(home)), []);
});

test("from another copy than the installed one, `--fix` leaves both the host file and the wrapper as they were (HEY-428)", async () => {
  const { home, io, checkout, hostPath } = oldHost();
  const before = snapshot(home);
  await assert.rejects(mendTool({ ...io, runsFrom: checkout }),
    (error: Error) => error.message.startsWith(`${hostPath}: \`tool\` names `) && error.message.includes("not the tool this process runs from"));
  assert.deepEqual(changed(before, snapshot(home)), []);
});
