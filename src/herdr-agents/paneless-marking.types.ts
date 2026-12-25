/**
 * One listed agent as {@link readAgents} reports it. `workspace` is the id herdr gives the workspace, when it gives one: a run caught starting by a restart has none on record, and is found by its label.
 * `paneless` is set only when herdr has shown its pane gone.
 */
export type ListedAgent = { label: string; status: string; workspace?: string; paneless?: boolean; };

/** A function that says one line of text. */
export type LineSink = (line: string) => void;

/** One herdr call: its arguments in, its output out. */
export type HerdrRun = (commandArguments: string[]) => string;

/** One herdr call that answers later: its arguments in, its output out. */
export type AsyncHerdrRun = (commandArguments: string[]) => Promise<string>;

/** What marking the paneless agents needs: the agents, their panes, the herdr call and the session they are listed in. */
export type PanelessMarking = { agents: ListedAgent[]; panes: Map<string, string>; run: HerdrRun; session: string };

/** What marking the paneless agents needs when the herdr call answers later. */
export type PanelessMarkingAsync = { agents: ListedAgent[]; panes: Map<string, string>; run: AsyncHerdrRun; session: string };
