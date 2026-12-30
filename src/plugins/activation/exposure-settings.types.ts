import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { Environment } from "../index.types.ts";

/** A host file's settings as far as the exposure choice reads them: the providers it names. */
export type Named = Readonly<{ providers: Providers }>;

/** Reads the settings of a host file the environment resolves. */
export type SettingsReader<Settings> = (environment: Environment) => Settings;
