import type { fakeHerdr } from "../herdr-events/fake-herdr.ts";

/** The herdr a fault-injected world runs on: whether it is down, and how many times it has started. */
export type HerdrWorldState = { down: boolean; starts: number };

/** The state a refused herdr call reads: whether herdr is down, and the prompts the board sent by pane. */
export type HerdrCallState = Readonly<{ state: { down: boolean }; prompts: Map<string, string[]>; base: ReturnType<typeof fakeHerdr> }>;

/** What a restart restores screens into: the fake herdr, and the status each board label has. */
export type HerdrRestoreTarget = Readonly<{ base: ReturnType<typeof fakeHerdr>; status: Map<string, string> }>;

/** The error a call of a killed herdr carries in `stderr`. */
export type HerdrRefusal = Error & { stderr?: string };

/** The workspaces open now, and the labels that were given a second one beside an open one. */
export type OpenedWorkspaces = Readonly<{ open: ReadonlyArray<Readonly<{ id: string; label: string }>>; doubled: readonly string[] }>;

/** What is read from herdr's calls so far: each workspace's label in the order asked for, the ones that are gone, and the doubled labels. */
export type WorkspaceLedger = Readonly<{ labels: string[]; gone: Set<string>; doubled: string[] }>;

/** The fake herdr's workspaces, and the death of one worker's process. */
export type HerdrWorkspaces = Readonly<{ killWorker: (label: string) => void; openWorkspaces: () => OpenedWorkspaces["open"]; doubled: () => readonly string[] }>;
