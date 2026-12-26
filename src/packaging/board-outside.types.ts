/** A comment the tracker issue holds: its body and when it was created. */
export type TrackerComment = { body: string; createdAt: string };

/** What the flag reader returned: whether `outside.board` is on, and what it said about a file it could not use. */
export type FlagReading = { on: boolean; said: string[] };

/** An edition Discussion as the fake code host holds it: its title and its URL. */
export type PublishedEdition = { title: string; url: string };

/** One step of the board-outside workflow, as its YAML parses. */
export type Step = { id?: string; name?: string; if?: string; uses?: string; env?: Record<string, string>; run?: string; with?: Record<string, string>; "working-directory"?: string };

/** The board-outside workflow file, as its YAML parses: the schedule, the permissions, and the steps of its one job. */
export type Workflow = { on: { schedule: { cron: string }[]; workflow_dispatch: unknown }; permissions: Record<string, string>; jobs: { act: { permissions: Record<string, string>; steps: Step[] } } };
