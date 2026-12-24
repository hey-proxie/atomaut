/**
 * The environment a spawned pane starts with, and the GitHub config directory the workers' `gh` calls use.
 */
import { hostConfigPath, HOST_CONFIG_ENV } from "../../host/host-config.ts";

/**
 * The account a spawned engineer acts as -- `ceo`'s ruling on #2323, which #916 makes `ceo`'s to make:
 * `a11ign-ai-workers`, like the standing three, and never the person.
 *
 * WHY THE SPAWN DECIDES AND A LIST DOES NOT. The `gh` wrapper routes by matching `HERDR_WORKSPACE_ID` against
 * a file of ids, and an instance gets a FRESH workspace id per row: `worker-4` ran in `wD` and `worker-5` in
 * `wE`, both absent, so every `gh` call they made from 09:42Z (2026-09-24) spent the chairman's GraphQL pool
 * and wrote as him. An explicit `GH_CONFIG_DIR` always wins in that wrapper, so setting it at spawn removes
 * the id list from the question altogether.
 */
export const WORKERS_GH_CONFIG_DIR = "/home/agent/workers/gh";

/**
 * The environment a spawned workspace's shell starts with. An `override` wins, key by key, because a caller
 * that names its own account has decided something this default has no business second-guessing.
 *
 * `ATOMAUT_HOST` IS THE FILE THE GATE ITSELF RESOLVED ({@link hostConfigPath}), WHETHER OR NOT THE GATE'S OWN ENVIRONMENT HAD IT
 * (#850, chairman a11ign#4957 cause 1). A pane did not inherit it, so in a worktree with no `.agent-org/project.json` of its own
 * (an atomaut one) `pr:open`, `worker:state` and the tests refused and twelve workers sat idle for up to ten hours.
 */
export function spawnEnvironment(override: Record<string, string> = {}): Record<string, string> {
  return { GH_CONFIG_DIR: WORKERS_GH_CONFIG_DIR, [HOST_CONFIG_ENV]: hostConfigPath(), ...override };
}
