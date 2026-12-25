import type { WritersView } from "../api/types.ts";
import type { useShell } from "../shell/ShellProvider.tsx";

/** One new-ticket request of the instance's writer runs. */
export type Run = WritersView["runs"][number];

/** The props of the card of one request still under way. */
export type CardProps = Readonly<{ run: Run; readAt: number | null; /** A Stop is out, or the connection is paused: the button waits. */ busy: boolean; onStop: (id: string) => void }>;

/** The props of the head of a card: its status, who is writing, the terminal and the Stop. */
export type RunHeadProps = Readonly<{ run: Run; queues: string; readAt: number | null; busy: boolean; stop: boolean; onStop: (id: string) => void }>;

/** The props of the note under a request that waits. */
export type RunNoteProps = Readonly<{ run: Run }>;

/** The props of the Open terminal link. */
export type OpenTerminalProps = Readonly<{ run: Run; readAt: number | null }>;

/** The arguments of following a terminal link: the request, when the runs were read, and the shell. */
export type FollowTerminalArguments = Readonly<{ run: Run; readAt: number | null; shell: ReturnType<typeof useShell> }>;
