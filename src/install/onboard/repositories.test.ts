import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { onboard, type OnboardDependencies, OnboardRefusalError } from "../onboard.ts";
import { clackPrompts, PromptCancelledError } from "../prompts/prompts.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import { Screen } from "../prompts/screen-fixture.ts";
import { hostOf, KEY, laptop, NO_PROMPTS, onboardWorld, options, pressEnter, trimmed } from "./onboard-world-fixture.ts";

test("onboard asks for repositories at a terminal, names a bare path after its directory, and does not start with --no-start", async () => {
  const answers: string[] = [];
  const { deps: onboardDependencies, home, repo, started, stored } = onboardWorld({ interactive: true }, answers);
  answers.push(repo, "");
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ start: false }), onboardDependencies);
  const hostFile = readFileSync(join(home, ".atomaut", "host.json"), "utf8");
  assert.deepEqual(JSON.parse(hostFile).clones, { "nbl-ui-netbox": repo });
  assert.deepEqual(started, []);
});

test("onboard refuses no repository, a relative one and a missing one, and says how to store a key it cannot read", async () => {
  const { deps: onboardDependencies, home, repo, printed } = onboardWorld();
  await assert.rejects(onboard(options(), onboardDependencies), /give at least one --repo/);
  await assert.rejects(onboard(options({ repos: ["x=relative/path"] }), onboardDependencies), /must be an absolute path/);
  const absent = join(home, "absent");
  await assert.rejects(onboard(options({ repos: [`x=${absent}`] }), onboardDependencies), /is not a directory/);
  await onboard(options({ repos: [repo], start: false }), onboardDependencies);
  const lines = trimmed(printed);
  const noKeyLine = "NO LINEAR KEY is readable from the Keychain service agent-org-linear. Store one with: security add-generic-password";
  assert.ok(lines.some((line) => line.startsWith(noKeyLine)));
  assert.ok(printed.includes("  ✗ Linear connected as the tracker"), "the plugin's line fails, with the fix beneath");
});

test("A11-186: at a terminal with no --repo onboard picks the repositories in the folder it runs in, writes the code host's names, and prints the summary before it writes the host file", async () => {
  const { deps: onboardDependencies, home, printed } = laptop();
  await onboard(options({ start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).clones, { "agent-org": join(home, "repos", "agent-org"), documents: join(home, "repos", "docs-site") });
  const summary = printed.findIndex((text) => text.includes("Repositories\n\n"));
  assert.ok(summary !== -1, printed.join("\n"));
  assert.match(printed[summary], /✓ documents +~\/repos\/docs-site +found/);
  assert.ok(printed.findIndex((text) => text.startsWith("  ✓ Settings written to ")) > summary, "the summary comes before the host file is written");
  assert.ok(printed.every((text) => !text.includes("Name the repositories a worker can choose from")), "the typed prompt is not asked");
});

test("A11-186: a held path is written as it was, not normalised, when the picker lists the same repository", async () => {
  const { deps: onboardDependencies, home } = laptop();
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  const trailing = `${join(home, "repos", "agent-org")}/`;
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { "agent-org": trailing } }));
  await onboard(options({ start: false }), onboardDependencies);
  assert.equal(hostOf(home).clones["agent-org"], trailing);
});

test("A11-186: a repository the host file already holds is kept at its path, whatever the picker lists", async () => {
  const { deps: onboardDependencies, home } = laptop();
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ clones: { documents: join(home, "src", "nbl-ui-netbox"), legacy: join(home, "src") } }));
  await onboard(options({ start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).clones, { documents: join(home, "src", "nbl-ui-netbox"), legacy: join(home, "src"), "agent-org": join(home, "repos", "agent-org") });
});

test("A11-186: an absent profile at a terminal records the picked repositories with their repository and a ~/ path, so a copy clones them on another machine", async () => {
  const answers = ["ZZ", "none", "none", "none", "local"];
  const { deps: onboardDependencies, home } = laptop({}, answers);
  await onboard(options({ profile: "new-laptop", start: false }), onboardDependencies);
  const saved = JSON.parse(readFileSync(join(home, ".atomaut", "profiles", "new-laptop.json"), "utf8"));
  assert.deepEqual(saved.repos, [{ name: "agent-org", remote: "a11ign/agent-org", path: "~/repos/agent-org" }, { name: "documents", remote: "a11ign/documents", path: "~/repos/docs-site" }]);
  assert.deepEqual(hostOf(home).clones, { "agent-org": join(home, "repos", "agent-org"), documents: join(home, "repos", "docs-site") });
});

test("A11-186: a repository picked from the code host and not yet cloned is cloned where the person is, and offered by name", async () => {
  const host = createFakeCodeHost("octo");
  host.seedOwners([{ login: "octo", kind: "account" }]);
  host.seedRepositories("octo", ["octo/dotfiles"]);
  const questions: string[] = [];
  const prompts: Prompts = {
    pickMany: async ({ message, choices, ticked }) => { questions.push(message); return message.startsWith("Organisations") || message.startsWith("Repositories to add") ? choices.map(({ value }) => value) : [...ticked]; },
    confirm: async ({ message }) => { questions.push(message); return true; },
    text: async ({ message, initial }) => { questions.push(message); return initial; },
  };
  const { deps: onboardDependencies, home } = laptop({ codeHost: () => host, prompts });
  await onboard(options({ start: false }), onboardDependencies);
  assert.deepEqual(host.repositoriesWorld.cloned, [{ fullName: "octo/dotfiles", path: join(home, "repos", "dotfiles") }]);
  assert.equal(hostOf(home).clones.dotfiles, join(home, "repos", "dotfiles"));
  assert.deepEqual(questions, ["Found 2 repositories in ~/repos", "Add repositories not cloned here?", "Organisations to add repositories from", "Repositories to add (type to filter)", "Clone into", "Clone 1 repository into ~/repos?",
    "Answer a short interview about what agent-org, documents, dotfiles prefer, for planners, workers and reviewers to read? Every question can be skipped.", "Which repositories?"]);
});

const ESCAPE = "\u{1B}";
const DELETE = "\u{7F}";
const [DOWN, ENTER, SPACE] = [`${ESCAPE}[B`, "\r", " "];

test("A11-222: the whole flow reads as a setup wizard: Space ticks in both lists, the Linear key step explains itself and checks the key, each clone is one line, and it ends with the machine set up and the next commands", async () => {
  const host = createFakeCodeHost("octo");
  host.seedOwners([{ login: "octo", kind: "account" }, { login: "a11ign", kind: "organisation" }]);
  host.seedRepositories("a11ign", ["a11ign/agent-org", "a11ign/documents", "a11ign/plugin", "a11ign/toolchain"]);
  const input = new PassThrough();
  const screen = new Screen();
  const output = Object.assign(new Writable({ write(chunk, _encoding, done) { screen.feed(String(chunk)); done(); } }), { columns: 100, rows: 40 });
  const world = laptop({
    codeHost: () => host, prompts: clackPrompts({ input, output }), out: { log: (line: string) => screen.feed(`${line}\n`) },
    askHidden: async (question) => { screen.feed(`${question}\n`); return KEY; },
  });
  const shown = (text: string) => screen.lines().join("\n").includes(text);
  const answerWhenShown = async (text: string, keys: readonly string[]) => {
    for (let waited = 0; !shown(text); waited += 10) {
      if (waited > 5000) throw new Error(`never drawn: ${text}\n${screen.lines().join("\n")}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    for (const key of keys) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      input.write(key);
    }
  };
  const flow = onboard(options({ start: true }), world.deps);
  await answerWhenShown("Found 2 repositories in ~/repos", [DOWN, SPACE, ENTER]);
  await answerWhenShown("Add repositories not cloned here?", ["y"]);
  await answerWhenShown("Organisations to add repositories from", [ENTER]);
  await answerWhenShown("Repositories to add (type to filter)", ["p", "l", "u", "g", SPACE, DELETE, DELETE, DELETE, DELETE, "t", "o", "o", "l", SPACE, ENTER]);
  await answerWhenShown("Clone into", [ENTER]);
  await answerWhenShown("Clone 2 repositories into ~/repos?", [ENTER]);
  await answerWhenShown("Let the board clone every other repository of a11ign", [ENTER]);
  await answerWhenShown("Answer a short interview about", [ENTER]);
  await flow;

  assert.deepEqual(host.repositoriesWorld.cloned.map(({ fullName }) => fullName), ["a11ign/plugin", "a11ign/toolchain"], "space ticked both in the filtered list");
  assert.deepEqual(Object.keys(hostOf(world.home).clones).toSorted((a, b) => Number(a > b) - Number(a < b)), ["agent-org", "plugin", "toolchain"], "and space unticked documents in the plain one");
  const transcript = screen.lines();
  const at = (line: string) => transcript.indexOf(line);
  for (const line of ["Connect to Linear", "atomaut keeps your Linear key in a private file, ~/.atomaut/linear.key, readable only by you.",
    "Create a personal API key at Linear → Settings → Security & access → Personal API keys, with Read and Write access.", "Paste your Linear API key (it is not shown):",
    "  ✓ Linear key works: signed in as Casey Chairman", "  ✓ Linear connected as the tracker", "  ✓ GitHub connected as the code host", "  ✓ Board served on this machine", "atomaut is set up on this machine."]) {
    assert.ok(at(line) >= 0, `${line}\n${transcript.join("\n")}`);
  }
  assert.ok(at("  ✓ a11ign/plugin  ~/repos/plugin") >= 0 && at("  ✓ a11ign/toolchain  ~/repos/toolchain") >= 0, "one progress line for each clone");
  assert.equal(transcript.filter((line) => line === "Repositories").length, 1, "and the summary table once, after them");
  assert.ok(at("Repositories") > at("  ✓ a11ign/toolchain  ~/repos/toolchain"));
  assert.ok(at("Connect to Linear") < at("  ✓ Linear key works: signed in as Casey Chairman") && at("  ✓ Linear key works: signed in as Casey Chairman") < at("  ✓ Linear connected as the tracker"));
  assert.ok(at("  ✓ Linear connected as the tracker") < at("atomaut is set up on this machine.") && at("atomaut is set up on this machine.") < at("Next:"));
  assert.ok(transcript.every((line) => !/gh repo clone|installed linear as|Cloning|gh-stack/.test(line)), "none of the internal words");
  assert.ok(!transcript.join("\n").includes(KEY), "and never the key");
  const path = process.env.ONBOARD_FLOW_TRANSCRIPT;
  if (path !== undefined && path !== "") writeFileSync(path, `${transcript.join("\n")}\n`);
});

test("A11-186: stopping a prompt refuses onboard by its sentence and writes nothing", async () => {
  const prompts: Prompts = { ...pressEnter(), pickMany: () => Promise.reject(new PromptCancelledError()) };
  const { deps: onboardDependencies, home, written } = laptop({ prompts });
  await assert.rejects(onboard(options({ start: false }), onboardDependencies), (error: unknown) => error instanceof OnboardRefusalError && error.message === "onboard was stopped at the repositories, and its other steps did not run");
  assert.deepEqual(written, []);
  assert.ok(!existsSync(join(home, ".atomaut", "host.json")));
});

test("A11-186: a code host without the repositories group is asked for paths, as it always was", async () => {
  const answers: string[] = [];
  const { deps: onboardDependencies, home, repo } = laptop({ codeHost: () => { const { repositories, ...bare } = createFakeCodeHost(); void repositories; return bare as ReturnType<OnboardDependencies["codeHost"]>; } }, answers);
  answers.push(repo, "");
  await onboard(options({ start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).clones, { "nbl-ui-netbox": repo });
});

test("A11-186: without a terminal --repo and a profile behave as they did: no list, no question, and no read of the code host's repositories", async () => {
  const host = createFakeCodeHost("octo");
  const { deps: onboardDependencies, home, repo, printed } = laptop({ interactive: false, codeHost: () => host, prompts: NO_PROMPTS });
  await onboard(options({ repos: [repo], start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).clones, { "nbl-ui-netbox": repo });
  assert.ok(printed.every((text) => !text.includes("Repositories\n\n")), "no summary without a terminal");
  assert.deepEqual(host.calls.filter((call) => /^(readOwners|readRepositories|cloneRepository)/.test(call)), [], "the code host's repositories are not read");
  await assert.rejects(onboard(options({ profile: "absent", start: false }), onboardDependencies), (error: unknown) => error instanceof OnboardRefusalError && /there is no profile at/.test(error.message));
  assert.deepEqual(host.calls.filter((call) => /^(readOwners|readRepositories|cloneRepository)/.test(call)), []);
});

test("A11-186: with --repo at a terminal the picker is not used", async () => {
  const { deps: onboardDependencies, home, repo } = laptop({ prompts: NO_PROMPTS });
  await onboard(options({ repos: [repo], start: false }), onboardDependencies);
  assert.deepEqual(hostOf(home).clones, { "nbl-ui-netbox": repo });
});
