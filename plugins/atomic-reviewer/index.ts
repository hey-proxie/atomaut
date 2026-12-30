// @ts-check
/**
 * IT IMPORTS CORE'S TYPES ONLY (ADR 0001). THE GATE STAYS CORE'S, shared with the org's own reviewer, and reaches the plugin through `dependencies.reviewing`, with the board's collaborators.
 * The plugin is named `atomic` though its folder is `atomic-reviewer`: live host files name it `atomic`, so its manifest's `agentOrg.name` keeps the name and no host file is migrated.
 */
import type { Reviewer } from "../../src/plugins/contracts/reviewer.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { atomicChecks } from "./checks.ts";
import { codexTrustSeam } from "./codex-trust.ts";
import { namesClaude } from "./engine/engine-choice.ts";
import type { FallbackEngineOption, FallbackModelOption } from "./index.types.ts";
import { ONBOARD_STEPS } from "./onboard.ts";
import { atomicReviewerPort, portWhereGateLoads } from "./port.ts";

/** The words of a first review, which the replay of recorded pull requests asks its reviewer with (`scripts/evals/review-eval.ts`). */
export { reviewWords } from "./prompt.ts";

/**
 * The host file's `fallbackModel`, when it names one.
 * @param settings the reviewer block of the host file
 * @param settings.fallbackModel the model to fall back to, when the host names one
 */
export const fallbackOf = ({ fallbackModel }: PluginSettings): FallbackModelOption => (typeof fallbackModel === "string" && fallbackModel.trim() !== "" ? { fallbackModel: fallbackModel.trim() } : {});

/**
 * The host file's `fallbackEngine`, when it names one the reviewer has: `claude`.
 * @param settings the reviewer block of the host file
 * @param settings.fallbackEngine the engine that reviews while Codex's limit is spent
 */
export const fallbackEngineOf = ({ fallbackEngine }: PluginSettings): FallbackEngineOption => (namesClaude(fallbackEngine) ? { fallbackEngine: "claude" } : {});

/**
 * The atomic reviewer. `load` reads the gate's modules and keeps a refusal rather than throwing it, and `refusal` says it: a host with no `primary` cannot load the gate, so the reviewer starts
 * none there. Building it asks the gate nothing, since the plugin is built at activation, before `load`; each call of the port asks it when it is used. It has no `release`: disabling the reviewer
 * stops NEW starts only, and a reviewer still running finishes and posts through the gate's door.
 * @param settings the reviewer block of the host file
 * @param dependencies what core gives the plugin
 */
export function create(settings: PluginSettings, dependencies: PluginDependencies): Reviewer {
  const { reviewing } = dependencies;
  const engines = { readLimits: () => reviewing.codex.read(dependencies.env), file: { stateDir: dependencies.stateDir, log: dependencies.log } };
  const port = portWhereGateLoads(atomicReviewerPort(reviewing, { codexTrust: codexTrustSeam(dependencies), engines, ready: { stateDir: dependencies.stateDir, log: dependencies.log } }, { ...fallbackOf(settings), ...fallbackEngineOf(settings) }), reviewing.gateRefusal);
  return { ...port, load: reviewing.loadGate, refusal: reviewing.gateRefusal };
}

/**
 * The rows doctor shows for the plugin: the gate's modules load, Codex is on the path and logged in, and Codex trusts the host file's repositories.
 * @param settings the reviewer block of the host file
 * @param dependencies what core gives the plugin
 */
export const doctorChecks = (settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> => atomicChecks(settings, dependencies);

/** The onboard steps for the reviewer: what onboard runs for it. */
export const onboardSteps = ONBOARD_STEPS;
