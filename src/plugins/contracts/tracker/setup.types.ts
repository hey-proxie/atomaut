/** Tracker contract: checking a team's setup and creating what it lacks (contract 1.14). */

/** The type of a state {@link TrackerSetup.createState} makes: one for work not started, such as a planned state, or one for work under way. */
export type NewStateType = "unstarted" | "started";

/**
 * What it takes to check a tracker's team and create what it lacks (contract 1.14, HEY-8). `team` is a team's key. Each operation THROWS for a team the tracker has none of and when the tracker refuses.
 * `createState` and `createLabel` make exactly the name asked. `createEpic` makes a plain ticket with no label, so the board never picks it as work, and answers its key.
 * `findEpic` answers the key of an open ticket of the team with exactly that title, or null: an epic is asked for before one is made, so a second machine on the same team makes no second one.
 */
export type TrackerSetup = Readonly<{
  /** Each state of `team`, by name, with the type the tracker gives it. */
  states(team: string): Promise<readonly Readonly<{ name: string; type: string }>[]>;
  /** The name of each label a ticket of `team` can be given: the team's own and the workspace's, so a name both hold is there twice. */
  labels(team: string): Promise<readonly string[]>;
  createState(team: string, name: string, type: NewStateType): Promise<void>;
  createLabel(team: string, name: string): Promise<void>;
  findEpic(team: string, title: string): Promise<Readonly<{ key: string }> | null>;
  createEpic(team: string, epic: Readonly<{ title: string; description: string }>): Promise<Readonly<{ key: string }>>;
}>;
