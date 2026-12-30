import type { RoleIdentity } from "../../../src/plugins/contracts/code-host.ts";

/** A role of the wrapper with the App it is declared with. */
export type RoleApp = Readonly<{ role: string; app: Extract<RoleIdentity, { mode: "github-apps" }> }>;
