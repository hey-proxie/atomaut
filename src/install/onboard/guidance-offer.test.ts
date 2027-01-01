import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { onboard } from "../onboard.ts";
import { PromptCancelledError } from "../prompts/prompts.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import type { InterviewChoices, Offer } from "./guidance-offer.types.ts";
import { laptop, options, pressEnter } from "./onboard-world-fixture.ts";
import { profileOf, seedProfile } from "./onboard-world-fixture/example-plugin.ts";

/** A laptop with two checkouts whose person answers the offer with `wanted`, picks `documents`, gives a default, and with `cancels` stops the first question, or with `fails` breaks at it. */
function machine({ wanted = false, cancels = false, fails = false }: InterviewChoices = {}) {
  const offers: Offer[] = [];
  const answers = ["Small changes", "", "One more"];
  const prompts: Prompts = {
    ...pressEnter(),
    confirm: async (question) => {
      if (!question.message.startsWith("Answer a short interview")) return false;
      offers.push(question);
      return wanted;
    },
    pickMany: async ({ message, ticked }) => (message === "Which repositories?" ? ["documents"] as never : [...ticked]),
    text: async ({ message, initial }) => {
      if (cancels && message.startsWith("Tradeoffs")) throw new PromptCancelledError();
      if (fails) throw new Error("the terminal is gone");
      return message.startsWith("Defaults:") ? answers.shift() ?? "" : initial;
    },
  };
  const world = laptop({ prompts });
  const principles = (folder: string): string => join(world.home, "repos", folder, ".atomaut", "design-principles.md");
  return { ...world, offers, principles };
}

const printed = (lines: readonly string[]): string => lines.join("\n");

test("HEY-638: at a terminal onboard offers the interview once, default No; No writes nothing", async () => {
  const made = machine();
  await onboard(options({ start: false }), made.deps);
  assert.deepEqual(made.offers.map(({ initial }) => initial), [false]);
  assert.match(made.offers[0].message, /about what agent-org, documents prefer,/);
  assert.equal(existsSync(made.principles("agent-org")), false);
  assert.equal(existsSync(made.principles("docs-site")), false);
});

test("HEY-638: Yes runs the interview in the repositories picked, and a repository that has guidance is not offered again", async () => {
  const made = machine({ wanted: true });
  await onboard(options({ start: false }), made.deps);
  assert.equal(readFileSync(made.principles("docs-site"), "utf8"), "# Design principles\n\n## Defaults\n\n- Small changes\n");
  assert.equal(existsSync(made.principles("agent-org")), false);
  const guided = machine({ wanted: true });
  mkdirSync(join(guided.home, "repos", "docs-site", ".atomaut"), { recursive: true });
  await onboard(options({ start: false }), guided.deps);
  assert.match(guided.offers[0].message, /about what agent-org prefers,/);
  assert.equal(readFileSync(guided.principles("agent-org"), "utf8"), "# Design principles\n\n## Defaults\n\n- Small changes\n", "the only one without guidance is not picked from a list");
});

test("HEY-638: an installation that was set up before is asked nothing new at a terminal", async () => {
  const made = machine({ wanted: true });
  mkdirSync(join(made.home, ".atomaut"), { recursive: true });
  writeFileSync(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: {} }));
  await onboard(options({ start: false }), made.deps);
  assert.deepEqual(made.offers, []);
  assert.doesNotMatch(printed(made.printed), /interview/i);
  assert.equal(existsSync(made.principles("agent-org")), false);
});

test("HEY-638: a cancelled interview writes nothing and onboard goes on to its ending", async () => {
  const made = machine({ wanted: true, cancels: true });
  await onboard(options({ start: false }), made.deps);
  assert.equal(existsSync(made.principles("docs-site")), false);
  assert.match(printed(made.printed), /The interview was stopped[\s\S]*atomaut ticket:pair/);
});

test("HEY-638: an interview that fails is a warning with what to run, and onboard goes on", async () => {
  const made = machine({ wanted: true, fails: true });
  await onboard(options({ start: false }), made.deps);
  assert.match(printed(made.printed), /the guidance interview stopped: the terminal is gone[\s\S]*run `atomaut guidance interview` in the repository[\s\S]*atomaut ticket:pair/);
});

test("HEY-638: without a terminal, and with a profile, onboard says nothing of the interview", async () => {
  const unattended = machine({ wanted: true });
  await onboard(options({ repos: [join(unattended.home, "repos", "agent-org")], start: false }), { ...unattended.deps, interactive: false });
  const profiled = machine({ wanted: true });
  const repository = { name: "agent-org", path: join(profiled.home, "repos", "agent-org") };
  seedProfile(profiled.home, repository.path);
  writeFileSync(join(profiled.home, ".atomaut", "profiles", "example-laptop.json"), JSON.stringify(profileOf(repository)));
  await onboard(options({ profile: "example-laptop", start: false }), profiled.deps);
  for (const made of [unattended, profiled]) {
    assert.deepEqual(made.offers, []);
    assert.doesNotMatch(printed(made.printed), /interview/i);
  }
});

test("HEY-638: a clone the host file keeps and that is no longer there is not offered, and not made again", async () => {
  const made = machine({ wanted: true });
  const gone = join(made.home, "moved-away");
  mkdirSync(join(made.home, ".atomaut"), { recursive: true });
  writeFileSync(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: { legacy: gone } }));
  await onboard(options({ start: false }), made.deps);
  assert.deepEqual(made.offers, []);
  assert.equal(existsSync(gone), false);
});

test("HEY-638: a person who stopped a repair question is not offered the interview", async () => {
  const made = machine({ wanted: true });
  const repair = { says: "Creating a label", creates: "a label", run: () => assert.fail("run") };
  const prompts: Prompts = { ...made.deps.prompts, confirm: async (question) => (question.message.startsWith("Create ") ? Promise.reject(new PromptCancelledError()) : made.deps.prompts.confirm(question)) };
  await onboard(options({ start: false }), { ...made.deps, prompts, diagnose: async () => [{ name: "ticket label", ok: false, detail: "missing", fix: null, repair }] });
  assert.deepEqual(made.offers, []);
});

test("HEY-638: a repository folder that is not a checkout is not offered", async () => {
  const made = machine({ wanted: true });
  const plain = join(made.home, "plain");
  mkdirSync(plain, { recursive: true });
  await onboard(options({ repos: [`plain=${plain}`], start: false }), made.deps);
  assert.deepEqual(made.offers, []);
});
