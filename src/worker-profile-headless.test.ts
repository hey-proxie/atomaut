/**
 * Keep this file `.ts`, not `.mjs`: `mjs-ratchet.test.ts` judges every `.mjs` file against its baseline, and a new test is `.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { agentArguments, PROFILES, profileFor, PER_ROW_DISALLOWED_TOOLS, WORKER_SETTINGS_PATH, AUTOCOMPACT_WINDOW_TOKENS }
  from "./worker-profile.ts";
import type { AgentProfile } from "./worker-profile.types.ts";
import type { SourceFileText } from "./worker-profile-headless.types.ts";

const CLAUDE = { kind: "claude", model: "sonnet", effort: "high" };
/** The caps a headless launch takes from its caller: `agentArgs` has no default for them. */
const CAPS = { maxTurns: 40, maxBudgetUsd: 2.5 };
const PANE_ONLY = ["--dangerously-skip-permissions", "--autocompact"];

/** The pane form exactly as it stood before #4075, written out so a change to it cannot also change this. */
const PANE_FORM_BEFORE = ["--model", "sonnet", "--effort", "high", "--dangerously-skip-permissions",
  "--disallowedTools", PER_ROW_DISALLOWED_TOOLS.join(","), "--autocompact", String(AUTOCOMPACT_WINDOW_TOKENS),
  "--settings", WORKER_SETTINGS_PATH];

const headless = () => agentArguments(CLAUDE, { headless: CAPS });
const valueAfter = (commandArguments: string[], flag: string) => commandArguments[commandArguments.indexOf(flag) + 1];

test("flag OFF: the launch arguments are byte-identical to today's, with or without an empty launch", () => {
  assert.deepEqual(agentArguments(CLAUDE), PANE_FORM_BEFORE);
  assert.deepEqual(agentArguments(CLAUDE, {}), PANE_FORM_BEFORE);
  assert.equal(agentArguments(CLAUDE).join("\0"), PANE_FORM_BEFORE.join("\0"));
  assert.notDeepEqual(headless(), PANE_FORM_BEFORE);
});

test("flag OFF: the codex arguments are untouched as well", () => {
  const codex = { kind: "codex", model: "gpt-5.6-luna", effort: "medium" };
  assert.deepEqual(agentArguments(codex, {}), ["-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="medium"',
    "-c", 'approval_policy="never"', "-c", 'sandbox_mode="workspace-write"']);
});

test("flag ON: the arguments carry the caps and the output format", () => {
  const commandArguments = headless();
  assert.equal(commandArguments[0], "-p");
  assert.equal(valueAfter(commandArguments, "--input-format"), "stream-json");
  assert.equal(valueAfter(commandArguments, "--output-format"), "stream-json");
  assert.ok(commandArguments.includes("--verbose"), "the CLI refuses stream-json output under -p without --verbose");
  assert.equal(valueAfter(commandArguments, "--max-turns"), "40");
  assert.equal(valueAfter(commandArguments, "--max-budget-usd"), "2.5");
  assert.equal(valueAfter(commandArguments, "--permission-prompts"), "none");
  assert.equal(valueAfter(commandArguments, "--model"), "sonnet");
  assert.equal(valueAfter(commandArguments, "--effort"), "high");
  assert.equal(valueAfter(agentArguments(CLAUDE, { headless: { maxTurns: 7, maxBudgetUsd: 0.5 } }), "--max-turns"), "7");
  for (const flag of ["-p", "--max-turns", "--max-budget-usd", "--output-format", "--permission-prompts"]) {
    assert.ok(!PANE_FORM_BEFORE.includes(flag), `${flag} is a headless-only flag`);
  }
});

test("flag ON: nothing the pane form needs is carried", () => {
  for (const flag of PANE_ONLY) {
    assert.ok(PANE_FORM_BEFORE.includes(flag), `positive control: the pane form carries ${flag}`);
    assert.ok(!headless().includes(flag), `headless must not carry ${flag}`);
  }
});

test("flag ON keeps the token levers that are not pane-shaped (#2750)", () => {
  assert.equal(valueAfter(headless(), "--disallowedTools"), PER_ROW_DISALLOWED_TOOLS.join(","));
  assert.equal(valueAfter(headless(), "--settings"), WORKER_SETTINGS_PATH);
});

test("flag ON refuses what it cannot launch: codex, a missing cap, a cap that is not a positive number", () => {
  const refuses = (profile: AgentProfile, headlessCaps: object) => assert.throws(() => agentArguments(profile, { headless: headlessCaps as never }));
  refuses({ kind: "codex", model: "gpt-5.6-luna", effort: "medium" }, CAPS);
  refuses(CLAUDE, { maxTurns: 40 });
  refuses(CLAUDE, { maxBudgetUsd: 2.5 });
  refuses(CLAUDE, { maxTurns: 0, maxBudgetUsd: 2.5 });
  refuses(CLAUDE, { maxTurns: 40, maxBudgetUsd: -1 });
  refuses(CLAUDE, { maxTurns: 4.5, maxBudgetUsd: 2.5 });
  refuses(CLAUDE, { maxTurns: NaN, maxBudgetUsd: 2.5 });
  assert.doesNotThrow(() => headless());
});

test("the flag is OFF by default: no profile carries it, and no cause turns it on", () => {
  const causes = Object.keys(PROFILES);
  assert.ok(causes.length > 0, "positive control: there are causes to look at");
  for (const cause of causes) assertFlagOffFor(cause);
});

function assertFlagOffFor(cause: string) {
  assert.ok(!("headless" in (PROFILES as Record<string, object>)[cause]), `${cause} carries a headless setting`);
  const got = profileFor(cause);
  if ("refusal" in got) throw new Error(got.refusal);
  if (got.kind === "claude") assert.ok(!agentArguments(got).includes("-p"), `${cause} launches headless`);
}

/**
 * `worker-profile.ts` spells `headless:` itself on purpose, and `trace/headless-pilot.ts` is the trial of that form, which a person starts by hand.
 * Every other module that spells it is a caller turning the form on.
 */
const SELF = new Set(["worker-profile.ts", "trace/headless-pilot.ts"]);
const TURNS_IT_ON = /agentArguments\([^)]*headless\s*:/;

function callersTurningItOn(files: SourceFileText[]) {
  return files.filter(({ name, text }) => !SELF.has(name) && TURNS_IT_ON.test(text)).map(({ name }) => name);
}

test("the flag is OFF by default: no module in src/ calls agentArgs with headless", () => {
  const directory = fileURLToPath(new URL(".", import.meta.url));
  const files = readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((n) => /\.(mjs|ts)$/.test(n) && !n.includes(".test."))
    .map((name) => ({ name, text: readFileSync(new URL(name, import.meta.url), "utf8") }));
  assert.ok(files.length > 50, "positive control: the scan read the src/ modules");
  assert.deepEqual(callersTurningItOn(files), []);
  assert.deepEqual(callersTurningItOn([{ name: "x.mjs", text: "agentArguments(p, { headless: caps })" }]), ["x.mjs"]);
  assert.deepEqual(callersTurningItOn([{ name: "x.mjs", text: "agentArguments(p)" }]), []);
});
