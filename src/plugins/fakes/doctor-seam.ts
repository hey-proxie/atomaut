// @ts-check
import type { DoctorDeps } from "../../install/doctor/doctor-deps.ts";
import { loadEnabled } from "../loader.ts";
import { defaultCatalog } from "../registry.ts";

/**
 * A doctor test reads no `project.json`, so the messaging state is a stub that declares no project.
 * The catalog is this checkout's own, so a host file that names `linear` reads, and its checks run through the deps the test injects.
 * @param over the parts of the seam the test replaces; any it leaves out keep their default
 */
export function fakeAgentOrgPlugins(over: Partial<DoctorDeps["agentOrgPlugins"]> = {}): DoctorDeps["agentOrgPlugins"] {
  return {
    catalog: defaultCatalog,
    load: (providers, catalog, deps, blocks) => loadEnabled(providers, catalog, deps, undefined, blocks),
    messaging: async () => ({ provider: null, why: "this test declares no project" }),
    messagingChecks: async () => [],
    ...over,
  };
}
