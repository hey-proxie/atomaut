import type { CodeHostWrapper, RoleIdentity, WrapperInputs } from "../../../src/plugins/contracts/code-host.ts";
import type { ExecResult, PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest/code-host-policy.types.ts";

/** One identity the code host policy names for a claim, which the wrapper checks read. */
export type ClaimIdentity = CodeHostPolicy["claimIdentities"][number];

/** The answer of a token mint: the status it exited with, its output and its error text. */
export type MintAnswer = { status: number | null; stdout: string; stderr: string };

/** A command a claim check recorded: its file, its arguments and the environment it was given. */
export type CommandCall = { file: string; args: readonly string[]; env: Record<string, string> | undefined };

/** A wrapper a host declares, with the inputs it is rendered from. */
export type DeclaredWrapper = { wrapper: CodeHostWrapper; inputs: WrapperInputs };

/** Makes the token of one role, and says how the mint went. */
export type Minter = (role: string) => MintAnswer;

/** Reads the script a role's wrapper runs, or nothing for a role that has none. */
export type ScriptLookup = (role: string) => string | undefined;

/** What the row of an App's commit status is built from. */
export type AppStatusRowInputs = { deps: PluginDependencies; script: string | undefined; claim: ClaimIdentity; app: Extract<RoleIdentity, { mode: "github-apps" }> };

/** The inputs of the row for an account that could not be read: its name, role, environment, repository and read result. */
export type UnreadableAccount = { name: string; role: string; env: ClaimIdentity["env"]; repo: string; result: ExecResult };

/** What {@link claimDeps} is asked besides the place and the installed wrapper: the permissions reader and the identities the claim uses. */
export type ClaimDependenciesAsk = { permissions: (role: string) => { status: number | null; stdout: string; stderr: string }; claim?: CodeHostPolicy["claimIdentities"] };
