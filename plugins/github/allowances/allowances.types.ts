import type { AllowanceAccount, AllowancePool } from "../../../src/plugins/contracts/allowances.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";

/** One allowance of one App to be read, and what runs the call. */
export type Read = Readonly<{ run: PluginDependencies["execAsync"]; account: AllowanceAccount; pool: AllowancePool }>;

/** One call a test saw: its arguments and the role it was made as. */
export type Call = Readonly<{ arguments_: readonly string[]; role: string | undefined }>;
