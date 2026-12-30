import type { ListedAgent } from "../herdr-agents/paneless-marking.types.ts";
/** Which herdr session a call is made in. Absent means {@link ORG_SESSION}. */
export type SessionOption = { session?: string };

/** A herdr call: it takes herdr's command arguments and answers with the text herdr printed. */
export type HerdrRun = (commandArguments: string[]) => string;

/** A herdr call over an async runner: it takes herdr's command arguments and answers with the text herdr printed. */
export type HerdrRunAsync = (commandArguments: string[]) => Promise<string>;

/** Where the paneless line goes: the stderr by default, or the function a caller gives. */
export type SayOption = { say?: (line: string) => void; };

/** The options of {@link readAgents}: the runner, the session it lists and where the paneless line goes. */
export type ReadAgentsOptions = SessionOption & SayOption & { run?: HerdrRun; };
/** The options of {@link readAgentsAsync}: as {@link ReadAgentsOptions}, over an async runner. */
export type ReadAgentsAsyncOptions = SessionOption & SayOption & { run?: HerdrRunAsync; };
/** The options of {@link readAgentSessions}: the runner and the session it lists. */
export type ReadAgentSessionsOptions = SessionOption & { run?: HerdrRun; };

/** The agents a herdr listing gives, and each workspace's root pane by its label. */
export type AgentsAndPanes = { agents: ListedAgent[]; panes: Map<string, string> };

/** A listed workspace as a seat's test reads it: its label, and its status when herdr gives one. */
export type LabelAndStatus = { label: string; status?: string; };

/** A function that undoes a change a test made, such as a restored environment variable. */
export type Undo = () => void;

/** A herdr stub a test installed: the file its calls are logged to, and the calls it recorded so far. */
export type StubHerdr = { log: string; calls: () => string[] };

/** A call a test makes and awaits, which may reject. */
export type Call = () => Promise<unknown>;

/** A function run on each tick of a timer. */
export type OnTick = () => void;

/** A workspace in a test's herdr listing: its label, its status, and its pane id when it has one. */
export type ListingWorkspace = { label: string; status: string; id?: string };

/** The panes a test's `pane read` refuses as gone, and those that fail for another reason. */
export type PaneReadFaults = { gone: string[]; broken: string[] };

/** A test's answer to a call that takes no arguments and returns herdr's text. */
export type StringAnswer = () => string;
