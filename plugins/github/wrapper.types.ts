import type { WrapperFile, WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import type { ExecOptions, ExecResult, PluginDependencies } from "../../src/plugins/manifest.ts";

/** A fake `exec` that records what it is asked to run and answers an exec result. */
export type Exec = (file: string, arguments_: readonly string[], options?: ExecOptions) => ExecResult;

/** Reads a file's text by its path. */
export type ReadFile = (path: string) => string;

/** What a test of the wrapper gives on top of its defaults: the minter's run, the reader of the template and the environment the wrapper reads. */
export type WrapperWithOptions = { exec?: Exec; readFile?: ReadFile; environment?: Record<string, string | undefined> };

/** The extra settings a refusal test gives on top of its inputs. */
export type RefusalExtras = { installed?: string; allowNoApps?: boolean; under?: boolean; realBin?: string; target?: string };

/** One command a fake exec was asked to run, with the environment it was given. */
export type CalledCommand = { file: string; args: readonly string[]; env: Readonly<Record<string, string>> | undefined };

/** The inputs of a mint failure check: the seams, the wrapper file, its inputs and the role. */
export type MintFailureInput = { dependencies: Pick<PluginDependencies, "exec" | "env">; file: (inputs: WrapperInputs) => WrapperFile; inputs: WrapperInputs; role: string };
