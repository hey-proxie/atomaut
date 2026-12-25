// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary CODEX_HOME and temporary clones; nothing reads the real ~/.codex
import { test } from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { secondEngineChecks, trustChecks, limitsCheck } from "./checks.ts";
import type { CodexConfigOf, LimitLineOptions } from "./checks.types.ts";
import { gateHelpers } from "../../src/plugins/reviewing-gate.ts";
import type { LimitsSaid } from "../../src/ticket-mode/review-limits/limit-words.types.ts";
import { codexLimitHelpers } from "../../src/ticket-mode/review-limits/review-limits.ts";
import assert from "node:assert/strict";

/**
 * Two clones the host file names, and the config Codex holds.
 * @param config the text of Codex's config, given the two clones, or null when there is no config file
 */
function machine(config: CodexConfigOf | null) {
  const root = temporaryDirectory("codex-trust-doctor-");
  const clones = { alpha: join(root, "repos", "alpha"), beta: join(root, "repos", "beta") };
  for (const clone of Object.values(clones)) mkdirSync(clone, { recursive: true });
  const file = join(root, "codex", "config.toml");
  if (config !== null) { mkdirSync(join(root, "codex")); writeFileSync(file, config(clones)); }
  return { clones, file, deps: { env: { CODEX_HOME: join(root, "codex") }, clones } };
}

const trusted = (path: string) => `[projects."${path}"]\ntrust_level = "trusted"\n`;

test("doctor flags a missing entry: with two clones, one trusted and one absent, the codex trust row fails, names the absent root and gives the fix", () => {
  const workstation = machine((clones) => trusted(clones.alpha));
  const [row] = trustChecks(workstation.deps);
  assert.deepEqual([row.name, row.ok], ["codex trust", false]);
  assert.equal(row.detail, `Codex does not trust ${workstation.clones.beta} (no entry): a review there stops on its "Trust this folder?" dialog`);
  assert.equal(row.fix, `run \`atomaut onboard\` again, or add \`[projects."${workstation.clones.beta}"]\` with \`trust_level = "trusted"\` to ${workstation.file}`);
  assert.equal(row.detail.includes(workstation.clones.alpha), false, "the trusted clone is not named");
  assert.equal(row.fix?.includes(workstation.clones.alpha), false, "nor in the fix");
});

test("doctor passes when every host repository is trusted", () => {
  const workstation = machine((clones) => trusted(clones.alpha) + trusted(clones.beta));
  const [row] = trustChecks(workstation.deps);
  assert.deepEqual([row.name, row.ok, row.fix], ["codex trust", true, null]);
});

test("doctor names every untrusted repository, an absent config counting as all of them, and an entry that says untrusted gets the fix for a person's entry", () => {
  const none = machine(null);
  const [all] = trustChecks(none.deps);
  assert.equal(all.ok, false);
  assert.ok(all.detail.includes(`${none.clones.alpha} (no entry), ${none.clones.beta} (no entry)`), all.detail);
  assert.equal(all.fix, `run \`atomaut onboard\` again, or add \`[projects."${none.clones.alpha}"]\` and \`[projects."${none.clones.beta}"]\` with \`trust_level = "trusted"\` to ${none.file}`);
  const set = machine((clones) => `[projects."${clones.alpha}"]\ntrust_level = "untrusted"\n${trusted(clones.beta)}`);
  const [row] = trustChecks(set.deps);
  assert.equal(row.ok, false);
  assert.ok(row.detail.includes(`${set.clones.alpha} (untrusted)`), row.detail);
  assert.equal(row.fix, `set \`trust_level = "trusted"\` in \`[projects."${set.clones.alpha}"]\` of ${set.file} (it says \`untrusted\`, which atomaut leaves as a person set it)`);
  assert.ok((row.fix ?? "").startsWith(`set \`trust_level = "trusted"\` in \`[projects."${set.clones.alpha}"]\` of ${set.file}`), row.fix ?? "");
});

test("doctor fails, naming the file, when the config cannot be parsed, and leaves it as it was", () => {
  const workstation = machine(() => "[[[");
  const [row] = trustChecks(workstation.deps);
  assert.equal(row.ok, false);
  assert.ok(row.detail.includes(workstation.file) && row.detail.includes("does not parse"), row.detail);
  assert.equal(readFileSync(workstation.file, "utf8"), "[[[");
});

test("doctor only reads: a config with no entry is as it was after the row", () => {
  const workstation = machine(() => "model = \"x\"\n");
  trustChecks(workstation.deps);
  assert.equal(readFileSync(workstation.file, "utf8"), "model = \"x\"\n");
});

const rowsFor = (settings: Record<string, unknown>, status: Record<string, number>) => secondEngineChecks(settings, { exec: (file) => ({ status: status[file] ?? 0, stdout: "", stderr: file === "bwrap" ? "bwrap: no user namespaces" : "" }) });

test("HEY-397: the second engine's row is asked only when the setting is on, and says what stops it", () => {
  assert.deepEqual(rowsFor({}, {}), []);
  assert.equal(rowsFor({ fallbackEngine: "claude" }, {})[0]?.ok, true);
  assert.match(rowsFor({ fallbackEngine: "claude" }, { which: 1 })[0]?.detail ?? "", /`claude` is not on PATH/);
  assert.match(rowsFor({ fallbackEngine: "claude" }, { bwrap: 1 })[0]?.detail ?? "", /cannot make a sandbox here \(bwrap: no user namespaces\)/);
  assert.match(rowsFor({ fallbackEngine: "codex" }, {})[0]?.detail ?? "", /names no engine/);
  assert.equal(rowsFor({ fallbackEngine: " claude " }, {})[0]?.ok, true, "trimmed, as the plugin reads it");
});

const codexLimitsRow = async (state: LimitsSaid["state"], settings: Record<string, unknown> = {}) => {
  const said: boolean[] = [];
  const codex = { ...codexLimitHelpers, said: async (_environment: unknown, { fallback }: LimitLineOptions) => (said.push(fallback), { line: "the line", state }) };
  const { ok, warning, detail } = await limitsCheck(settings, { env: {}, reviewing: { ...gateHelpers(), codex } });
  return { ok, warning, detail, fallback: said[0] };
};

test("HEY-397: the codex limits row fails only when a limit runs short with no second engine, and warns when nothing current says", async () => {
  assert.deepEqual(await codexLimitsRow("read"), { ok: true, warning: undefined, detail: "the line", fallback: false });
  assert.deepEqual(await codexLimitsRow("unknown"), { ok: true, warning: true, detail: "the line", fallback: false });
  assert.deepEqual(await codexLimitsRow("short"), { ok: false, warning: undefined, detail: "the line", fallback: false });
  assert.deepEqual(await codexLimitsRow("short", { fallbackEngine: "claude" }), { ok: true, warning: true, detail: "the line", fallback: true });
});
