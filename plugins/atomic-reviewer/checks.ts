// @ts-check
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import { hostRepositories, untrustedHostRepositories } from "./codex-trust.ts";
import type { UntrustedRepository } from "./codex-trust.types.ts";
import type { PluginSettings, PluginDeps, PluginCheck } from "../../src/plugins/manifest.types.ts";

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
 * The gate's check (its modules must load, or no reviewer starts a run), Codex's checks and Codex's trust of the host file's repositories. They are asked only of an enabled atomic reviewer, since a disabled one needs neither the gate nor Codex.
 * @param settings the plugin's settings: `fallbackEngine`, when set, asks for its row
 * @param dependencies the reviewer's gate, the process runner and the environment
 */
export async function atomicChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> {
  await dependencies.reviewing.loadGate();
  const refusal = dependencies.reviewing.gateRefusal();
  const gate = refusal === null ? ok("reviewer gate", "the gate's modules load") : failed("reviewer gate", refusal, "fix what it names: no reviewer starts while the gate does not load");
  return [gate, ...codexChecks(dependencies), ...trustChecks(dependencies), ...secondEngineChecks(settings, dependencies)];
}

const SECOND_ENGINE_ROW = "second review engine";

/**
 * The row of the second engine, asked only when `fallbackEngine` is set: `claude` is on the path and `bwrap` can make its sandbox.
 * @param settings the plugin's settings
 * @param deps the process runner, as `exec`
 */
export function secondEngineChecks(settings: PluginSettings, deps: Pick<PluginDeps, "exec">): PluginCheck[] {
  const { fallbackEngine } = settings;
  if (fallbackEngine === undefined || fallbackEngine === "") return [];
  if (fallbackEngine !== "claude") return [failed(SECOND_ENGINE_ROW, `tickets.providers.reviewer.fallbackEngine is ${JSON.stringify(fallbackEngine)}, which names no engine`, "set it to \"claude\", or unset it")];
  if (deps.exec("which", ["claude"]).status !== 0) return [failed(SECOND_ENGINE_ROW, "`claude` is not on PATH, so no review can run on Claude Code", "install Claude Code, then run `atomaut doctor` again")];
  const sandbox = deps.exec("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "true"]);
  if (sandbox.status !== 0) return [failed(SECOND_ENGINE_ROW, `\`bwrap\` cannot make a sandbox here (${sandbox.stderr.trim().split("\n")[0] || "it did not run"}), so no Claude reviewer starts`, "install bubblewrap and let it make user namespaces, then run `atomaut doctor` again")];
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
  const path = codexPath(dependencies);
  if (path === null) {
    return [{ ...failed("codex", "`codex` is not on PATH, so the atomic reviewer cannot run", "install Codex (`npm install -g @openai/codex`), then run `codex login`"), repair: { item: "frozen", says: "install the Codex the pin names" } }];
  }
  const status = codexStatus(dependencies);
  if (status === 0) return [ok("codex", `${path}, logged in`)];
  return [{ ...failed("codex", status === null ? `${path} could not run \`codex login status\`` : "Codex is not logged in", "run `codex login`, then `atomaut doctor` again"), repair: { item: "access", says: "log in to Codex" } }];
}

/**
 * Where `codex` is on the path, or null when it is not.
 * @param dependencies the process runner, as `exec`
 */
export function codexPath(dependencies: Pick<PluginDependencies, "exec">): string | null {
  const found = dependencies.exec("which", ["codex"]);
  return found.status === 0 && found.stdout.trim() !== "" ? found.stdout.trim().split("\n", 1)[0] : null;
}
