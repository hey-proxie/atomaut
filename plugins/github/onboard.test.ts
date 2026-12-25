// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a fake `exec`: no GitHub CLI runs, and no extension is installed
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps as fakePluginDependencies } from "../../src/plugins/fakes/deps.ts";
import type { KeyPathEntry, MachineOptions, RecordedCommand } from "./onboard.types.ts";
import type { ExecOptions, ExecResult, OnboardStepDeps as OnboardStepDependencies, PluginSettings } from "../../src/plugins/manifest.ts";
import { keep, ONBOARD_STEPS } from "./onboard.ts";

const LISTED = "gh stack  github/gh-stack  v0.2.1\n";
const WORKERS: PluginSettings = { gh: { workers: "/home/agent/workers" } };

/**
 * A `gh` whose extension is listed once `install` has run (when it succeeds), recording each call's environment and command.
 * @param install the answer to the install command
 * @param options the machine's options
 * @param options.listedAtFirst whether the extension is listed before any install runs
 */
function machine(install: ExecResult, { listedAtFirst = false }: MachineOptions = {}) {
  let listed = listedAtFirst;
  const calls: RecordedCommand[] = [];
  const exec = (_file: string, arguments_: readonly string[], options?: ExecOptions): ExecResult => {
    calls.push({ command: arguments_.join(" "), env: options?.env });
    if (arguments_[1] === "install") {
      if (install.status === 0) listed = true;
      return install;
    }
    return { status: 0, stdout: listed ? LISTED : "", stderr: "" };
  };
  const step = (dependencies: Partial<OnboardStepDependencies> = {}): OnboardStepDependencies => ({ ...fakePluginDependencies({ exec }), interactive: false, answered: false, ask: async () => "", askSecret: async () => "", writeFile: () => undefined, platform: "linux", home: "/home/me", agentOrgHome: "/home/me/.agent-org", flags: {}, ...dependencies });
  return { calls, exec, step, deps: fakePluginDependencies({ exec }) };
}

const run = (settings: PluginSettings, dependencies: OnboardStepDependencies) => ONBOARD_STEPS[0].run(settings, dependencies);

test("the plugin has two onboard steps, the extension's and the Apps' keys", () => {
  assert.deepEqual(ONBOARD_STEPS.map(({ name }) => name), ["gh stack extension", "App keys"]);
  assert.ok(ONBOARD_STEPS.every(({ explain }) => explain.length > 0));
});

test("A11-106: onboard installs the stack extension for the workers' account when it is missing, and says so", async () => {
  const { calls, step } = machine({ status: 0, stdout: "", stderr: "" });
  const answer = await run(WORKERS, step());
  assert.ok(calls.some(({ command }) => command === "extension install github/gh-stack"), "the extension is installed");
  assert.ok(calls.every(({ env }) => env?.GH_CONFIG_DIR === "/home/agent/workers/gh"), "every call runs as the workers' account");
  assert.deepEqual(answer, { ok: true, detail: "installed the github/gh-stack extension (v0.2.1), which a worker links a stacked pull request with", summary: "GitHub stacked pull requests ready" },
    "the line a person reads is the summary; the extension's name and version are the detail, for --verbose");
});

test("A11-106: onboard does not install the stack extension again where it is listed", async () => {
  const { calls, step } = machine({ status: 0, stdout: "", stderr: "" }, { listedAtFirst: true });
  const answer = await run({}, step());
  assert.deepEqual(calls.map(({ command }) => command), ["extension list"], "a listed extension is not installed again");
  assert.deepEqual(answer, { ok: true, detail: "the github/gh-stack extension is installed (v0.2.1), which a worker links a stacked pull request with", summary: "GitHub stacked pull requests ready" });
});

test("A11-106: a stack extension that fails to install is said with its reason and the command to run, and is not thrown", async () => {
  const { step } = machine({ status: 1, stdout: "", stderr: "could not reach github.com\nmore" });
  const answer = await run(WORKERS, step());
  assert.equal(answer.ok, false);
  assert.equal(answer.summary, "GitHub stacked pull requests are not set up");
  assert.equal(answer.detail, "could not install the github/gh-stack extension: could not reach github.com. Run `GH_CONFIG_DIR=/home/agent/workers/gh gh extension install github/gh-stack` by hand, then `atomaut doctor`.");
});

test("A11-145: a host that sets stack to false is not asked for the stack extension", async () => {
  const { calls, step } = machine({ status: 0, stdout: "", stderr: "" });
  assert.deepEqual(await run({ stack: false }, step()), { ok: true, detail: "" });
  assert.deepEqual(calls, []);
});

test("A11-106: update keeps the extension present: said when it was installed, said as an error when it could not be, and nothing when it is there", () => {
  const installed = machine({ status: 0, stdout: "", stderr: "" });
  assert.deepEqual(keep(WORKERS, installed.deps), [{ ok: true, detail: "installed the github/gh-stack extension (v0.2.1)" }]);
  const there = machine({ status: 0, stdout: "", stderr: "" }, { listedAtFirst: true });
  assert.deepEqual(keep(WORKERS, there.deps), []);
  assert.deepEqual(there.calls.map(({ command }) => command), ["extension list"]);
  const failing = machine({ status: 1, stdout: "", stderr: "no network" });
  assert.deepEqual(keep(WORKERS, failing.deps), [{ ok: false, detail: "the github/gh-stack extension is missing and could not be installed: no network" }]);
});

test("A11-106: update keeps the extension whatever the stack setting says, as it always did", () => {
  const { calls, deps: dependencies } = machine({ status: 0, stdout: "", stderr: "" }, { listedAtFirst: true });
  keep({ stack: false }, dependencies);
  assert.deepEqual(calls.map(({ command }) => command), ["extension list"]);
});

const KEY_TEXT = "-----BEGIN RSA PRIVATE KEY-----\nSECRET-KEY-BYTES\n-----END RSA PRIVATE KEY-----\n";
const REVIEWER_APP = { slug: "acme-reviewer", appId: 4242, installationId: 77 };
const runKeys = (settings: PluginSettings, dependencies: OnboardStepDependencies) => ONBOARD_STEPS[1].run(settings, dependencies);

/**
 * A person at a terminal who answers `answer` for the key's path, with `files` on disk, recording what was written and what was asked.
 * @param answer what the person answers each question with
 * @param over the step dependencies to replace the defaults of
 */
function person(answer: string, over: Partial<OnboardStepDependencies> = {}) {
  const files: Record<string, string> = { "/home/me/Downloads/key.pem": KEY_TEXT };
  const written: Record<string, string> = {};
  const asked: string[] = [];
  const dependencies: OnboardStepDependencies = { ...fakePluginDependencies({ readFile: (path) => { if (files[path] === undefined) throw new Error(`ENOENT: ${path}`); return files[path]; }, mode: (path) => (files[path] === undefined ? null : 0o600) }),
    interactive: true, answered: true, ask: async (question) => { asked.push(question); return answer; }, askSecret: async () => "", writeFile: (path, text) => { written[path] = text; }, platform: "linux",
    home: "/home/me", agentOrgHome: "/home/me/.agent-org", flags: { reviewerApp: REVIEWER_APP }, ...over };
  return { deps: dependencies, written, asked };
}

test("A11-145: the reviewer App's key is copied beside the host file, mode 600 by the writer, and the identity names it; the key's text is never said", async () => {
  const { deps: dependencies, written, asked } = person("~/Downloads/key.pem");
  const answer = await runKeys({}, dependencies);
  assert.deepEqual(asked, ["Path to the downloaded private key (.pem) of the reviewer App acme-reviewer, or an empty line to add it later: "]);
  assert.deepEqual(written, { "/home/me/.agent-org/apps/acme-reviewer.pem": KEY_TEXT }, "the key is written where the host file will name it, and nowhere else");
  assert.deepEqual(answer, { ok: true, detail: "copied the reviewer App's key to /home/me/.agent-org/apps/acme-reviewer.pem, mode 600; its text is not shown", summary: "Reviewer App key copied",
    settings: { identity: { reviewer: { mode: "github-apps", slug: "acme-reviewer", appId: 4242, installationId: 77, keyPath: "/home/me/.agent-org/apps/acme-reviewer.pem" } } } });
  assert.ok(!JSON.stringify(answer).includes("SECRET-KEY-BYTES"));
});

test("A11-145: the identity the step returns keeps the roles the host file already declares", async () => {
  const { deps: dependencies } = person("/home/me/Downloads/key.pem");
  const held = { workers: { mode: "github-apps", appId: "1", keyPath: "/k/workers.pem" }, reviewer: { mode: "github-apps", appId: "9", keyPath: "/gone/reviewer.pem" } };
  const answer = await runKeys({ identity: held }, dependencies);
  assert.deepEqual(Object.keys((answer.settings?.identity as Record<string, unknown>)), ["workers", "reviewer"]);
  assert.deepEqual((answer.settings?.identity as Record<string, unknown>).workers, held.workers, "another role's App is as it was");
  assert.equal(((answer.settings?.identity as Record<string, KeyPathEntry>).reviewer).keyPath, "/home/me/.agent-org/apps/acme-reviewer.pem", "a reviewer whose key is gone is replaced by the one just copied");
});

test("A11-145: a reviewer identity whose key is readable is kept, nothing is asked, and a profile that names no App asks nothing either", async () => {
  const held = { identity: { reviewer: { mode: "github-apps", appId: "9", keyPath: "/home/me/Downloads/key.pem" } } };
  const kept = person("never asked");
  assert.deepEqual(await runKeys(held, kept.deps), { ok: true, detail: "" });
  assert.deepEqual([kept.asked, kept.written], [[], {}]);
  const none = person("never asked", { flags: {} });
  assert.deepEqual(await runKeys({}, none.deps), { ok: true, detail: "" });
  assert.deepEqual(none.asked, []);
});

test("A11-145: with no terminal the step says where the key is missing and how to add it, and asks for nothing", async () => {
  const { deps: dependencies, asked, written } = person("never asked", { interactive: false });
  assert.deepEqual(await runKeys({}, dependencies), { ok: false, summary: "Reviewer App key is not set", detail: "NO reviewer App key is set for acme-reviewer. Run `atomaut onboard --profile <name>` at a terminal, which asks for the path of the App's downloaded .pem file." },
    "a missing key is a step that did not pass, so it is a ✗ line and not a warning only --verbose shows");
  assert.deepEqual([asked, written], [[], {}]);
});

test("A11-145: an empty answer adds the key later: nothing is copied and no identity is named", async () => {
  const { deps: dependencies, written } = person(" ".repeat(3));
  assert.deepEqual(await runKeys({}, dependencies), { ok: true, detail: "" });
  assert.deepEqual(written, {});
});

test("A11-145: a key's path that is not absolute, or cannot be read, THROWS its sentence, which refuses onboard, and nothing is written", async () => {
  const relative = person("keys/app.pem");
  await assert.rejects(runKeys({}, relative.deps), /^Error: the reviewer App's key must be an absolute path$/);
  const missing = person("/home/me/Downloads/nothing.pem");
  await assert.rejects(runKeys({}, missing.deps), /^Error: the reviewer App's key cannot be read at \/home\/me\/Downloads\/nothing\.pem$/);
  assert.deepEqual([relative.written, missing.written], [{}, {}]);
});
