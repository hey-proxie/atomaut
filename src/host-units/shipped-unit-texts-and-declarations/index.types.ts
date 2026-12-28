/**
 * The types the shipped unit readers share: the host and project declarations, the dependencies a reader takes, and the context a unit's text is read from.
 */
import type { readdirSync, readFileSync } from "node:fs";

import type { UnitsDeclaration } from "../../host/host-config.ts";
import type { HostConfig } from "../../host/host-config.types.ts";

export type { EventsDeclaration, UnitsDeclaration } from "../../host/host-config.ts";
export type { HostConfig } from "../../host/host-config.types.ts";

/**
 * `declaredKeys` stands in for the project's top-level keys, which decide `OPTIONAL_UNITS`; a fixture directory declares none. `projectUnitsDir` is the project's own units: the real one when `shippedDir` is left to default, and NONE when a test hands its own `shippedDir`, so a fixture directory is never silently joined by a11ign's eight units. `host` and `units` stand in for the two declarations a template is rendered from. `env` is where `@@tool@@` looks for the installed tool (`ATOMAUT_HOME`): the process's own when left out.
 */
export type ShippedDependencies = { shippedDir?: string, projectUnitsDir?: string, readDir?: typeof readdirSync, read?: typeof readFileSync, host?: HostConfig, units?: UnitsDeclaration, declaredKeys?: ReadonlySet<string>, projectRoot?: string, env?: NodeJS.ProcessEnv, exposureProvider?: (host: HostConfig, environment: NodeJS.ProcessEnv) => string | undefined };

/** The reads a unit's text is taken from, as `shippedContext` hands them out. */
export type ShippedContext = {
  toolDir: string; projectDir: string | null; read: typeof readFileSync; values: () => Record<string, string>; host: () => HostConfig;
  hostFile: () => string;
};
