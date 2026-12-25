import type { ServiceDeps as ServiceDependencies, ServiceName } from "../service.ts";

/** A service action as the guard tests run it: which services it accepts, and how it runs on one. */
export type ServiceAction = Readonly<{ accepts: (name: ServiceName) => boolean; run: (name: ServiceName, dependencies: ServiceDependencies) => unknown }>;

/** One case of the guard: an action's verb, the platform it runs on, and the service it acts on. */
export type ActionCase = { verb: string; platform: NodeJS.Platform; name: ServiceName };

/** The machine an action runs on in a guard test: its platform, its service, and the environment it runs in. */
export type ActionMachine = { platform: NodeJS.Platform; name: ServiceName; env: NodeJS.ProcessEnv };
