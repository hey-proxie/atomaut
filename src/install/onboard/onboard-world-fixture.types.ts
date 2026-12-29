import type { ExecOptions } from "../../plugins/manifest.ts";
import type { OnboardDependencies } from "../onboard.ts";
import type { RunResult } from "../service.ts";

/** A marketplace the fake `claude` lists: its name, its source, and the repository it is in. */
export type Marketplace = { name: string; source: string; repo: string | null };

/** The home folder a fake program writes into, read when the program runs. */
export type HomeOf = () => string;

/** An override of a program run: the answer, or undefined to let the fake run it. */
export type RunOverride = (file: string, commandArguments: string[]) => RunResult | undefined;

/** A program run that answers with its result. */
export type RunProgram = (file: string, commandArguments: string[]) => RunResult;

/** One call a fake machine made to `gh`: the command, and the environment it was given. */
export type CallRecord = { command: string; env: unknown };

/** What a fake machine recorded of its run: the printed lines, the stored keys, and each step asked and answered. */
export type Seen = {
  stored: Map<string, string>; printed: string[]; started: string[]; ran: string[]; asked: string[]; hidden: string[]; written: string[];
  programAnswers: Record<string, (commandArguments: string[]) => RunResult>; currentPlugins: () => string | null; setPlugins: (text: string | null) => void;
};

/** The part of the fake onboard's dependencies named by `K`. */
export type Fake<K extends keyof OnboardDependencies> = Pick<OnboardDependencies, K>;

/** A program a fake machine is asked to run, with the state it answers from. */
export type ProgramCall = { seen: Seen; file: string; args: readonly string[]; execOptions: ExecOptions | undefined };

/** One provider's block of the written host file: its name, whether it is on, and whatever settings its plugin takes. */
export type WrittenProvider = { enabled?: boolean; connectors?: unknown; key?: unknown; [setting: string]: unknown };

/** The host file as onboard writes it, as far as the tests read it. */
export type OnboardedHost = {
  clones: Record<string, string>;
  tickets: { capture?: boolean; cloneOrganisation?: unknown; dependencyEpic?: unknown; connectors?: unknown; pick?: unknown; plugins?: unknown; plan?: unknown; planner?: unknown; writer?: unknown; brief?: unknown; review?: unknown; linearKey?: unknown; terminal?: unknown;
    providers: Record<string, WrittenProvider> };
};
