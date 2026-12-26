// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the in-memory fake, the prompts are a script and the checkouts are scratch folders each holding a `.git/config`
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { onboard } from "../onboard.ts";
import type { Prompts } from "../prompts.types.ts";
import { hostOf, laptop, options, pressEnter, profileOf, seedProfile } from "./onboard-world-fixture.ts";
import type { AskedQuestion, MachineChoices, ProfileAnswer } from "./clone-organisation-offer.types.ts";

const OTHERS = ["a11ign/agent-org", "a11ign/documents", "a11ign/lab", "a11ign/plugin"];

const chosen = (home: string): unknown => hostOf(home).tickets.cloneOrganisation;

test("after the repositories are chosen, onboard asks once whether to clone the organisation's others, default no, with their number; No writes nothing", async () => {
  const made = machine();
  await onboard(options({ start: false }), made.deps);
  assert.deepEqual(made.asked, [{ message: "Let the board clone every other repository of a11ign by itself? 2 now, and new ones as they are made", initial: false }]);
  assert.equal("cloneOrganisation" in hostOf(made.home).tickets, false);
});

test("Yes writes tickets.cloneOrganisation true, and a second run asks nothing", async () => {
  const made = machine({ answer: true });
  await onboard(options({ start: false }), made.deps);
  assert.equal(chosen(made.home), true);
  await onboard(options({ start: false }), made.deps);
  assert.equal(made.asked.length, 1);
});

/** Onboards a machine whose organisation holds `listed`, with a yes ready, and asserts that nothing was asked or written. */
async function assertNotAsked(listed: readonly string[] | false): Promise<void> {
  const made = machine({ listed, answer: true });
  await onboard(options({ start: false }), made.deps);
  assert.deepEqual([made.asked, chosen(made.home)], [[], undefined], String(listed));
}

/** A laptop with two checkouts, whose organisation holds `listed`, answering the question about the rest with `answer`; `asked` keeps each yes or no put to the person. */
function machine({ listed = OTHERS, answer = false }: MachineChoices = {}) {
  const host = createFakeCodeHost("octo");
  host.seedOwners(null);
  if (listed !== false) host.seedRepositories("a11ign", [...listed]);
  const asked: AskedQuestion[] = [];
  const prompts: Prompts = { ...pressEnter(), confirm: async ({ message, initial }) => { if (message.startsWith("Let the board")) asked.push({ message, initial }); return message.startsWith("Let the board") && answer; } };
  return { ...laptop({ codeHost: () => host, prompts }), asked };
}

test("an organisation with no other repository, or one that cannot be listed, is not asked about", async () => {
  await assertNotAsked(OTHERS.slice(0, 2));
  await assertNotAsked(false);
});

test("without a terminal nothing is asked and the answer is no", async () => {
  const made = machine({ answer: true });
  await onboard(options({ repos: [join(made.home, "repos", "agent-org")], start: false }), { ...made.deps, interactive: false });
  assert.deepEqual([made.asked, chosen(made.home)], [[], undefined]);
});

/** Onboards, with no terminal, from a profile that answers as `expected` says, and asserts that the host file holds what `expected` says is written. */
async function assertProfileAnswer(expected: ProfileAnswer): Promise<void> {
  const { answer, written } = expected;
  const made = machine({ answer: true });
  const repository = { name: "agent-org", path: join(made.home, "repos", "agent-org") };
  seedProfile(made.home, repository.path);
  writeFileSync(join(made.home, ".atomaut", "profiles", "example-laptop.json"), JSON.stringify({ ...profileOf(repository), cloneOrganisation: answer }));
  await onboard(options({ profile: "example-laptop", start: false }), { ...made.deps, interactive: false });
  assert.deepEqual([made.asked, chosen(made.home)], [[], written]);
}

test("a profile carries the answer, with no terminal needed", async () => {
  await assertProfileAnswer({ answer: true, written: true });
  await assertProfileAnswer({ answer: false, written: undefined });
});
