import type { RoleIdentity, WrapperFile, WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import type { ExecOptions, ExecResult, PluginDependencies } from "../../src/plugins/manifest.ts";

/** A fake `exec` that records what it is asked to run and answers an exec result. */
export type Exec = (file: string, arguments_: readonly string[], options?: ExecOptions) => ExecResult;

/** Reads a file's text by its path. */
export type ReadFile = (path: string) => string;

/** What a test of the wrapper gives on top of its defaults: the minter's run, the reader of the template and the environment the wrapper reads. */
export type WrapperWithOptions = { exec?: Exec; readFile?: ReadFile; environment?: Record<string, string | undefined> };

/** The extra settings a refusal test gives on top of its inputs. */
export type RefusalExtras = { installed?: string | null; allowNoApps?: boolean; under?: boolean; realBin?: string; target?: string };

/** One command a fake exec was asked to run, with the environment it was given. */
export type CalledCommand = { file: string; args: readonly string[]; env: Readonly<Record<string, string>> | undefined };

/** The permissions an App installation holds, with its slug and URL, as GitHub answers the minting probe. */
export type InstallationPermissions = Readonly<{ permissions: Readonly<Record<string, string>>; appSlug: string | null; htmlUrl: string | null }>;

/** One role of the wrapper with its App, as the minting probe is asked about it. */
export type ProbeRole = { role: string; app: Extract<RoleIdentity, { mode: "github-apps" }> };

/** The reason a permissions read or mint failed. */
export type PermissionFailure = Readonly<{ failure: string }>;

/** The fields of a permissions answer, each read as it came. */
export type PermissionsReading = { permissions?: unknown; appSlug?: unknown; htmlUrl?: unknown };

/** A wrapper found on disk, with the target it was found at and the identity it names. */
export type FoundWrapper = { target: string; installed: string | null };

/** The inputs of a divergent-roles check: the expected and installed wrapper text, and the target. */
export type DivergentRolesInput = { inputs: WrapperInputs; target: string; installed: string; expected: string };

/** The inputs of a mint failure check: the seams, the wrapper file, its inputs and the role. */
export type MintFailureInput = { dependencies: Pick<PluginDependencies, "exec" | "env">; file: (inputs: WrapperInputs) => WrapperFile; inputs: WrapperInputs; role: string };

/** A role of the wrapper with the App it is declared with. */
export type RoleApp = Readonly<{ role: string; app: Extract<RoleIdentity, { mode: "github-apps" }> }>;
