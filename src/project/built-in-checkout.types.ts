import type { homeHostConfig } from "../host/host-config.ts";
import type { homeProjectDeclaration } from "./project-config.ts";

/** The project's declaration and the host's configuration, read together for one checkout. */
export type HomeConfigs = Readonly<{
  declaration: ReturnType<typeof homeProjectDeclaration>;
  host: ReturnType<typeof homeHostConfig>;
}>;

/** Reads the home configurations, or gives null when either is not readable. */
export type HomeConfigsReader = () => HomeConfigs | null;
