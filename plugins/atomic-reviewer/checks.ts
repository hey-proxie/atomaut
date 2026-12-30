// @ts-check
import type { ExecResult, PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { hostRepositories, untrustedHostRepositories } from "./codex-trust.ts";
import type { UntrustedRepository } from "./codex-trust.types.ts";
import { namesClaude } from "./engine/engine-choice.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** How long `codex login status` is given. */
export const CODEX_MS = 60_000;

/**
 * The exit status of `codex login status`, or null when it cannot run.
 * @param dependencies the process runner, as `exec`
 */
export const codexStatus = (dependencies: Pick<PluginDependencies, "exec">): number | null => dependencies.exec("codex", ["login", "status"], { timeoutMs: CODEX_MS }).status;

/**
 * The entry Codex's config needs for a root, as the words of a fix.
 * @param root the project root
 */
const entryOf = (root: string): string => `\`[projects."${root}"]\``;

/**
 * The gate's check (its modules must load, or no reviewer starts a run), Codex's checks, Codex's trust of the host file's repositories and what is left of its limits. They are asked only of an enabled atomic reviewer, since a disabled one needs neither the gate nor Codex.
 * @param settings the plugin's settings: `fallbackEngine`, when set, asks for its row
 * @param dependencies the reviewer's gate, the process runner and the environment
 */
export async function atomicChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> {
  await dependencies.reviewing.loadGate();
  const refusal = dependencies.reviewing.gateRefusal();
  const gate = refusal === null ? ok("reviewer gate", "the gate's modules load") : failed("reviewer gate", refusal, "fix what it names: no reviewer starts while the gate does not load");
  return [gate, ...codexChecks(dependencies), ...trustChecks(dependencies), await limitsCheck(settings, dependencies), ...secondEngineChecks(settings, dependencies)];
}

const LIMITS_ROW = "codex limits";

/**
 * What Codex's session files say of the plan's limits (HEY-397), in the words `check_in` says them. It fails only when a limit is spent or runs out before its reset with no second engine set; with one
 * set that is a warning, since reviews go on. A reading that is old, missing or unreadable passes with a warning, so it never fails a host that has not reviewed yet.
 * @param settings the plugin's settings: `fallbackEngine`
 * @param dependencies the reading of the limits and the environment it is read from
 */
export async function limitsCheck(settings: PluginSettings, dependencies: Pick<PluginDependencies, "reviewing" | "env">): Promise<PluginCheck> {
  const fallback = namesClaude(settings.fallbackEngine);
  const { line, state } = await dependencies.reviewing.codex.said(dependencies.env, { fallback });
  if (state === "read") return ok(LIMITS_ROW, line);
  if (state === "unknown") return { ...ok(LIMITS_ROW, line), warning: true, fix: "nothing to do: the next Codex session writes a new reading" };
  if (fallback) return { ...ok(LIMITS_ROW, line), warning: true, fix: "nothing to do: reviews run on Claude Code until the reset" };
  return failed(LIMITS_ROW, line, "set tickets.providers.reviewer.fallbackEngine to \"claude\", or wait for the reset");
}

const SECOND_ENGINE_ROW = "second review engine";

/**
 * The row of the second engine, asked only when `fallbackEngine` is set: `claude` is on the path and `bwrap` can make its sandbox.
 * @param settings the plugin's settings
 * @param dependencies the process runner, as `exec`
 */
export function secondEngineChecks(settings: PluginSettings, dependencies: Pick<PluginDependencies, "exec">): PluginCheck[] {
  const fallbackEngine = typeof settings.fallbackEngine === "string" ? settings.fallbackEngine.trim() : settings.fallbackEngine;
  if (fallbackEngine === undefined || fallbackEngine === "") return [];
  if (fallbackEngine !== "claude") return [failed(SECOND_ENGINE_ROW, `tickets.providers.reviewer.fallbackEngine is ${JSON.stringify(fallbackEngine)}, which names no engine`, "set it to \"claude\", or unset it")];
  const claude = dependencies.exec("which", ["claude"]).status;
  if (claude === null) return [unlocated(SECOND_ENGINE_ROW, "claude", "Claude Code")];
  if (claude !== 0) return [failed(SECOND_ENGINE_ROW, "`claude` is not on PATH, so no review can run on Claude Code", "install Claude Code, then run `atomaut doctor` again")];
  const sandbox = dependencies.exec("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "true"]);
  if (sandbox.status !== 0) return [failed(SECOND_ENGINE_ROW, `\`bwrap\` cannot make a sandbox here (${sandbox.stderr.trim().split("\n", 1)[0] || "it did not run"}), so no Claude reviewer starts`, "install bubblewrap and let it make user namespaces, then run `atomaut doctor` again")];
  return [ok(SECOND_ENGINE_ROW, "Claude Code reviews while Codex's limit is spent: `claude` is on PATH and `bwrap` works")];
}

/**
 * Whether Codex trusts every repository the host file names: an untrusted one stops a review on Codex's "Trust this folder?" dialog. Reads Codex's config and never writes it.
 * @param dependencies the environment and the clones the host file's repositories are read from
 */
export function trustChecks(dependencies: Pick<PluginDependencies, "env" | "clones">): PluginCheck[] {
  if (hostRepositories(dependencies.clones).length === 0) return [ok("codex trust", "the host file names no repositories, so Codex has none to trust")];
  const found = untrustedHostRepositories(dependencies);
  if ("refusal" in found) return [failed("codex trust", found.refusal, `fix ${found.file} (or move it aside so Codex writes a new one), then run \`atomaut doctor\` again`)];
  if (found.untrusted.length === 0) return [ok("codex trust", `Codex trusts every repository the host file names (${found.file})`)];
  const named = found.untrusted.map(({ root, level }) => (level === "absent" ? `${root} (no entry)` : `${root} (${level})`));
  return [failed("codex trust", `Codex does not trust ${named.join(", ")}: a review there stops on its "Trust this folder?" dialog`, trustFixOf(found.untrusted, found.file))];
}

/**
 * The fix for the host repositories Codex does not trust: onboard adds an absent entry, and an entry a person set is theirs to change.
 * @param untrusted the repositories Codex does not trust, each with its trust level
 * @param file the Codex config file the entries are in
 */
function trustFixOf(untrusted: readonly UntrustedRepository[], file: string): string {
  const absent = untrusted.filter(({ level }) => level === "absent").map(({ root }) => entryOf(root));
  const set = untrusted.filter(({ level }) => level !== "absent");
  const adding = absent.length === 0 ? [] : [`run \`atomaut onboard\` again, or add ${absent.join(" and ")} with \`trust_level = "trusted"\` to ${file}`];
  const changing = set.map(({ root, level }) => `set \`trust_level = "trusted"\` in ${entryOf(root)} of ${file} (it says \`${level}\`, which atomaut leaves as a person set it)`);
  return [...adding, ...changing].join("; ");
}

/**
 * Codex, which the atomic reviewer runs on: on the path, and logged in. Onboard installs neither Codex nor its login, since that needs the person's account, so each failure names the one thing to do. Codex has a pinned version, so installing it is a change to a pinned tool, which the fleet makes as one whole run. A login is the account the reviewer runs as: a person's.
 * @param dependencies the process runner, as `exec`
 */
export function codexChecks(dependencies: Pick<PluginDependencies, "exec">): PluginCheck[] {
  const found = whichCodex(dependencies);
  if (found.status === null) return [unlocated("codex", "codex", "Codex")];
  const path = codexPathIn(found);
  if (path === null) {
    return [{ ...failed("codex", "`codex` is not on PATH, so the atomic reviewer cannot run", "install Codex (`npm install -g @openai/codex`), then run `codex login`"), repair: { item: "frozen", says: "install the Codex the pin names" } }];
  }
  const status = codexStatus(dependencies);
  if (status === 0) return [ok("codex", `${path}, logged in`)];
  return [{ ...failed("codex", status === null ? `${path} could not run \`codex login status\`` : "Codex is not logged in", "run `codex login`, then `atomaut doctor` again"), repair: { item: "access", says: "log in to Codex" } }];
}

/**
 * The words of a `which` that was stopped or ran out of time, which says nothing about whether the program is there.
 * @param program the program asked about
 * @param name what a person calls it
 */
export const notLocated = (program: string, name: string): string => `\`which ${program}\` did not answer, so it is not known whether ${name} is installed`;

const unlocated = (row: string, program: string, name: string): PluginCheck => failed(row, notLocated(program, name), "run `atomaut doctor` again");

/**
 * What `which codex` answers. A null status is no answer: it was stopped or ran out of time.
 * @param dependencies the process runner, as `exec`
 */
export const whichCodex = (dependencies: Pick<PluginDependencies, "exec">): ExecResult => dependencies.exec("which", ["codex"]);

/**
 * Where `codex` is on the path, or null when it is not or `which` did not answer. PURE.
 * @param found what {@link whichCodex} answered
 */
export function codexPathIn(found: ExecResult): string | null {
  return found.status === 0 && found.stdout.trim() !== "" ? found.stdout.trim().split("\n", 1)[0] : null;
}
