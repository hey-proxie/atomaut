// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every command runs against a scratch copy of a host file, in a scratch folder
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { HOST, MESSAGING, projectOf, RUN, type Scratch, scratch, settingsOf } from "./cli-fixture.ts";
import { planContextOf } from "./cli.ts";
import { pluginHealth } from "./health.ts";
import { buildCatalog } from "./registry.ts";

const PLACEHOLDER = "<your instruction, naming {prs} and {dir}>";
const SLACK_INSTALL = `atomaut plugin install slack --set 'run=${PLACEHOLDER}' --confirm`;

test("uninstall removes the block, the concern falls back to its default, and the output says so", async () => {
  const host = scratch();
  const { status, out } = await host.run("uninstall", "slack");
  assert.equal(status, 0);
  assert.match(out, /uninstalled slack: the publisher falls back to its default, none/);
  assert.equal(JSON.parse(host.text()).tickets.providers.publish, undefined);
  assert.equal(settingsOf(host.text()).publish, null);
  assert.equal((await host.run("uninstall", "slack")).err, `atomaut plugin: slack is not installed: run \`${SLACK_INSTALL}\``);
});

const hostOf = (providers: Record<string, unknown>) => JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { providers } });

const STARTING_POINTS: readonly (readonly [string, Record<string, unknown>, Record<string, unknown> | undefined])[] = [
  ["nothing set", {}, undefined],
  ["tailscale on", { exposure: { provider: "tailscale" } }, undefined],
  ["tailscale off", { exposure: { provider: "tailscale", enabled: false } }, undefined],
  ["voice on", {}, { provider: "voice" }],
  ["voice off", {}, { provider: "voice", enabled: false }],
  ["telegram", {}, MESSAGING],
  ["github-issues", { tracker: { provider: "github-issues" } }, undefined],
];

/** Runs every install command the page would show on the `hostText` and `projectText` files. */
async function assertEveryCommandAccepted(hostText: string, projectText: string): Promise<void> {
  const entries = await entriesOf(scratch(hostText), scratch(projectText));
  const offered = entries.filter(({ installed }) => !installed);
  assert.ok(offered.length > 0);
  for (const { installCommand } of offered) await assertAccepted(installCommand, hostText, projectText);
}

/** The entry the Plugins page would show for each plugin, read from the files of `host` and `project`. */
async function entriesOf(host: Scratch, project: Scratch) {
  const { providers, messaging, catalog } = await planContextOf({ hostPath: host.hostPath, projectPath: project.hostPath, catalog: buildCatalog() });
  const health = pluginHealth({ catalog, providers, messaging, load: { loaded: [], unbuilt: [], refusals: [] }, checks: {}, version: "v0.0.0" });
  return health.concerns.flatMap((concern) => concern.plugins);
}

/** Runs `installCommand` as pasted, on fresh copies of the `hostText` and `projectText` files, and fails unless the CLI accepts it. */
async function assertAccepted(installCommand: string, hostText: string, projectText: string): Promise<void> {
  const [program, subcommand, ...argv] = shellWords(installCommand).map(filledIn);
  assert.deepEqual([program, subcommand], ["atomaut", "plugin"]);
  const project = scratch(projectText);
  const { status, err } = await scratch(hostText, project.hostPath).run(...argv);
  assert.equal(status, 0, `${installCommand}: ${err}`);
}

/** A `word` of a printed command, with the person's own value where its placeholder stood (HEY-268). */
const filledIn = (word: string): string => word.replace(`run=${PLACEHOLDER}`, `run=${RUN}`);

/** The words a real shell makes of `command`, as a person who pastes it would have them. */
function shellWords(command: string): string[] {
  const { status, stdout, stderr } = spawnSync("bash", ["-c", `printf '%s\\0' ${command}`], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout.split("\0").slice(0, -1);
}

for (const [label, providers, messaging] of STARTING_POINTS) {
  test(`HEY-255: every install command the Plugins page shows is accepted by the CLI, with ${label}`, async () => {
    await assertEveryCommandAccepted(hostOf(providers), projectOf(messaging));
  });
}

test("HEY-255: telegram's printed command over voice writes both paths with `~` and keeps core's own messaging settings", async () => {
  const core = { summary: { at: "08:00" }, milestones: "docs/milestones.json", liveDelivery: ["liaison"] };
  const project = scratch(projectOf({ provider: "voice", ...core }));
  const host = scratch(HOST, project.hostPath);
  const telegram = (await entriesOf(host, project)).find(({ name }) => name === "telegram")!;
  const result = await host.run(...shellWords(telegram.installCommand).slice(2));
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(JSON.parse(project.text()).messaging, { provider: "telegram", enabled: true, ...core, tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman.json" });
});

test("HEY-268: slack's printed command pasted unedited is refused, naming the placeholder, and nothing is written", async () => {
  const initial = hostOf({});
  const host = scratch(initial);
  const { status, err } = await host.run(...shellWords(SLACK_INSTALL).slice(2));
  assert.equal(status, 1);
  assert.equal(err, `atomaut plugin: run still holds its placeholder: put your own value in place of \`${PLACEHOLDER}\``);
  assert.equal(host.text(), initial);
  assert.equal(host.backup(), null);
});
