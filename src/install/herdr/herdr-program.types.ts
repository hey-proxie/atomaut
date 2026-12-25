import type { Env as Environment } from "../paths.types.ts";
import type { RunResult } from "../service.ts";

/** herdr's own newest version, as `herdr.dev` publishes it, or why it is not known. */
export type HerdrNewest = Readonly<{ version: string }> | Readonly<{ why: string }>;

/** Reads the JSON at a URL. */
export type JsonGetter = (url: string) => Promise<unknown>;

/** Runs `herdr` with its arguments, and the environment added to this process's, as the person runs it. */
export type HerdrRun = (arguments_: string[], environment?: Environment) => RunResult;

/** A plugin's own step: `sh` run with `args` in the plugin's folder `root`, with `env` added to this process's. A step that cannot start, or does not finish in time, is a result with no status. */
export type PluginActionRun = (root: string, arguments_: readonly string[], environment: Environment) => RunResult;
