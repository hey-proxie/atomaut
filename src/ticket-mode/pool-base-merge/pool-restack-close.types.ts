// @ts-check

import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host/pull-writes.types.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { ConflictAt } from "../queue/rounds/queue-conflict-rounds.types.ts";
import type { ConflictRound, EmptyMemberInput, RestackBelow, RestackDone } from "../stacked-pulls/stack-restack.types.ts";

/** What closing an empty member of a stack is asked with. */
export type CloseInput = Readonly<{ url: string; below: RestackBelow; done: RestackDone; read: Pick<StackMergeFacts, "base" | "defaultBranch" | "head" | "settled">; previousNote: string | undefined; mayWrite: () => boolean }>;

/** What the restack decided for one pull request: its note (null clears it), whether its branch moved or conflicts or the member is empty, and the feedback of the conflict round it earns. */
export type MemberRestack = Readonly<{ note: string | null; moved: boolean; feedback: string | null; conflict?: ConflictAt }>;

/** A member of a restack with the facts its close note is written from. */
export type CloseNoteInput = { url: string; below: RestackBelow; done: RestackDone | undefined; read: StackMergeFacts; previousNote: string | undefined; note: string | null; mayWrite: () => boolean; };

/** A member of a restack whose own changes are noted. */
export type OwnChangesNoteInput = { url: string; below: RestackBelow; done: RestackDone; read: CloseInput["read"]; previousNote: string | undefined; head: string | null };

/** A member of a restack that is empty, with what was observed of it. */
export type EmptyCloseNoteInput = { url: string; below: RestackBelow; done: RestackDone; previousNote: string | undefined; observed: EmptyMemberInput };

/** A member of a restack whose head is to be confirmed. */
export type ConfirmRestackInput = { url: string; done: RestackDone; head: string };

/** A pull request and the head its branch moved from. */
export type FollowHeadInput = { url: string; from: string };

/** What a restack remembers for a member: its done record, head and what happened. */
export type RestackRememberInput = { url: string; done: RestackDone; head: string | null; what: "ownChangesAt" | "emptyAt" };

/** What a restack's outcome is applied with. */
export type RestackOutcomeInput = { key: string; url: string; read: StackMergeFacts; below: RestackBelow; round: ConflictRound; at: ConflictAt; result: UpdateBranchResult; };

/** What a restack test's world is built with: the code host and the next pull request. */
export type WorldOptions = { codeHost?: (host: ReturnType<typeof createFakeCodeHost>) => CodeHost; next?: Record<string, unknown> };
