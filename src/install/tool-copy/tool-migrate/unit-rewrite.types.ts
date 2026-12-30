import type { Warn } from "../../migration/index.types.ts";
import type { ServiceDependencies, ServiceName, Unit } from "../../service.ts";

/** A unit that was rewritten, with the name of the service it runs. */
export type Rewritten = Readonly<{ name: ServiceName; unit: Unit }>;

/** How units are rewritten: the entry they run through, the update's environment, the service manager and where warnings go. */
export type Rewriting = Readonly<{ entry: string; env: NodeJS.ProcessEnv; services: ServiceDependencies; warn: Warn }>;

/** What the rewritten launchd jobs are loaded again with: the updater's environment, the service manager and where warnings go. */
export type LaunchdReloading = Readonly<{ env: NodeJS.ProcessEnv; services: ServiceDependencies; warn: Warn }>;
