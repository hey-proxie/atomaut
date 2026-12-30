import type { BlockersUnread } from "../../ticket-mode/queue/waits/queue-start-reads.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Call } from "../board/fake-board.test.support.types.ts";
import type { Arguments } from "../tool-arguments.types.ts";

/** What the tracker tools need: the board. */
export type TrackerToolDependencies = Readonly<{ board: BoardClient }>;

/** What the routes answer that the tools read. A ticket filed on another board (HEY-138) answers `board` and `movedTo`, and no team or label of this one. */
/** A ticket the board filed, with its key, url, team, label and title. */
export type Filed = Readonly<{ key: string; url: string; team: string; label: string; title: string }>;

/** A ticket filed on the board that owns its repository, and the board it was moved to. */
export type FiledOnOwner = Readonly<{ key: string; url: string; board: string; movedTo: string }>;

/** What the board answers to an unlink: whether a relation was removed, and the decision heading it was recorded under. */
export type Unlinked = Readonly<{ removed: boolean; heading?: string; blockersUnread?: BlockersUnread }>;

/** What the board answers to a link: whether the relation was added, whether it was not because a ticket is archived, and the decision heading it was recorded under. */
export type Linked = Readonly<{ added: boolean; archived?: boolean; heading?: string; blockersUnread?: BlockersUnread }>;

/** What the board answers to a move: the state it came from and went to, and the decision heading it was recorded under. */
export type Moved = Readonly<{ from: string; to: string; heading?: string }>;

/** The spec of a choice among named words: the arguments it reads, the argument's name, the words it accepts and the word it falls back to. */
export type ChoiceSpec<T extends string> = Readonly<{ args: Arguments; name: string; names: readonly T[]; fallback?: T }>;

/** What a tracker tool answers when the test calls it: the text, whether it is an error, and the calls the board received. */
export type CalledTool = Readonly<{ text: string; isError?: boolean; calls: Call[] }>;
