import type { readdirSync } from "node:fs";

import type { HostModeReading } from "./host-mode.types.ts";
import type { HostConfig, ShippedContext, ShippedDependencies } from "./shipped-unit-texts-and-declarations/index.types.ts";

/** The options of listing the shipped units: the directory they are in, the reader, the project's own units directory, the prefix, the declared keys, the host, the environment and the exposure provider. */
export type ShippedUnitsOptions = { directory?: string; read?: typeof readdirSync; projectUnitsDir?: string; prefix?: string; declaredKeys?: ReadonlySet<string>; host?: HostConfig; env?: NodeJS.ProcessEnv; exposureProvider?: ShippedDependencies["exposureProvider"]; };

/** The seams the refusals of the templates are read with: the declared keys, the host, the environment and the exposure provider. */
export type RefusalSeams = { declaredKeys?: ReadonlySet<string>; host?: HostConfig; env: NodeJS.ProcessEnv; exposureProvider: RefusalReads["exposureProvider"] };

/** The host read on first need: the host the refusals use, or none. */
export type HostRead = { host: HostConfig | undefined };

/** What an installed unit's text is made of: the shipped name, the rendered text, the environment and the context it is read in. */
export type InstalledUnitTextParts = { shipped: string; rendered: string; env: NodeJS.ProcessEnv; context: ShippedContext };

/** A reader of a text file as UTF-8, as the reads of the host's declarations are made. */
export type Utf8FileReader = (path: string, encoding: "utf8") => string;

/** A value computed once, boxed so that a computed `undefined` is kept. */
export type MemoBox<T> = { value: T };

/** A computation that gives a value when called. */
export type Computation<T> = () => T;

/** A computation remembered after its first call. */
export type Memoized<T> = () => T;

/** The seams the host's scripts are listed with: the directory they are in, the directory reader and the plugin's host directory, or none. */
/** The seams the shipped host scripts are read with: the reader, and the plugin's host directory. */
export type ShippedHostScriptsSeams = { directory?: string; read?: typeof readdirSync; pluginDir?: string; };

/** The options of listing the shipped host scripts: the directory of the scripts, and the seams they are read with. */
export type ShippedHostScriptsOptions = ShippedHostScriptsSeams & { directory?: string; };

/** What the refusals read about the host and the project: each read on first need, and kept for the templates after it. */
export type RefusalReads = {
  env: NodeJS.ProcessEnv;
  exposureProvider: (host: HostConfig, environment: NodeJS.ProcessEnv) => string | undefined;
  hostOf: () => HostConfig | undefined;
  keysOf: () => ReadonlySet<string>;
  modeOf: (declared: HostConfig) => HostModeReading;
};

/** The seams the templates' refusals are read with: the declared keys, the host, the environment and the exposure provider. */
export type TemplateRefusalSeams = Partial<Pick<ShippedDependencies, "declaredKeys" | "host" | "env" | "exposureProvider">>;

/** Why a template is refused by name, or `null` when it is shipped. */
export type TemplateRefusal = (name: string) => string | null;

/** The part of a project's declaration that names its repositories, as written: any of it may be missing or of another type. */
export type RepositoryDeclaration = { code?: readonly { repo?: unknown }[] };
