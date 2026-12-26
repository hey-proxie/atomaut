// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The fake Linear the Linear tests answer from, and the ticket, state, blocker and comment answers they read.
 */
import assert from "node:assert/strict";
import { LINEAR_API } from "../linear.ts";
import type { CompletedState, GraphqlRequest, RecordedCall, RecordedRequest, TimedComment, UploadAnswer, UploadedAttachment } from "./linear-fixture.types.ts";

export const node = (identifier: string, extra: Record<string, unknown> = {}) => ({
  identifier, title: `Title ${identifier}`, description: null, url: `https://linear.app/x/issue/${identifier}`, branchName: identifier.toLowerCase(),
  priority: 2, state: { name: "Backlog", position: 0 }, team: { key: identifier.split("-", 1)[0] }, project: { name: "Visual Explorer - GA" }, parent: null, ...extra,
});
/**
 * Linear's answer to the read of a ticket's attachments.
 * @param nodes the attachments the ticket holds, each a url and a title
 */
export const attached = (...nodes: UploadedAttachment[]) => ({ data: { issues: { nodes: [{ attachments: { nodes } }] } } });

/**
 * The GraphQL request a recorded call sent, read back as its query and variables.
 * @param requests the recorded calls, the first of which is read
 */
export const queried = (requests: RecordedCall[]): GraphqlRequest => JSON.parse(String(requests[0].init.body));

/**
 * Linear's answer to the read attachPlan starts with: the ticket's id, its state's type, its team's states and its uploads.
 * @param type the state type the ticket is in, such as backlog
 * @param uploads the attachments the ticket already holds, each a url and a title
 */
export const planning = (type: string, ...uploads: UploadedAttachment[]) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state: { type, name: type === "backlog" ? "Backlog" : "In Progress" }, team: { states: { nodes: [{ id: "s-backlog", name: "Backlog" }, { id: "s-planned", name: "Planned" }] } }, attachments: { nodes: uploads },
}] } } });
export const signed = (n: number) => ({ data: { fileUpload: { success: true, uploadFile: { uploadUrl: `https://storage.example/upload-${n}?sig=1`, assetUrl: `https://uploads.linear.app/org/asset-${n}`,
  headers: [{ key: "x-goog-content-length-range", value: "1,100" }] } } } });
/** Linear's answer to a mutation it carried out, and to one it did not. */
export const done = { data: { issueUpdate: { success: true }, attachmentCreate: { success: true } } };
export const notDone = { data: { issueUpdate: { success: false }, attachmentCreate: { success: false } } };

/**
 * Linear's answer to moveToWorkingState's read: the ticket's id, its state, and its team's states.
 * @param type the state type the ticket is in
 * @param name the state's name, as Linear shows it
 */
export const working = (type: string, name: string) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state: { type, name }, team: { states: { nodes: [{ id: "s-planned", name: "Planned" }, { id: "s-progress", name: "In Progress" }] } },
}] } } });

/**
 * Linear's answer to the read of the blocked ticket: its id, and the tickets already recorded as blocking it.
 * @param blockers the identifiers of the tickets already recorded as blocking it
 */
export const blocked = (...blockers: string[]) => ({ data: { issues: { nodes: [{ id: "uuid-blocked", inverseRelations: { nodes: [
  ...blockers.map((identifier) => ({ type: "blocks", issue: { identifier } })),
  { type: "related", issue: { identifier: "NBF-3" } },
] } }] } } });
export const created = { data: { issueRelationCreate: { success: true } } };
export const notCreated = { data: { issueRelationCreate: { success: false } } };

/**
 * A ticket in state `type` and `name`, with its team's states: a started one, and the completed states given, each with its position.
 * @param type the state type the ticket is in
 * @param name the state's name
 * @param completed the team's completed states, each with its position
 */
export const finishable = (type: string, name: string, completed: CompletedState[] = [{ id: "s-done", name: "Done", position: 3 }]) => ({
  data: { issues: { nodes: [{ id: "uuid-1", state: { type, name }, team: { states: { nodes: [
    { id: "s-progress", name: "In Progress", type: "started", position: 1 }, ...completed.map((state) => ({ ...state, type: "completed" })),
  ] } } }] } } });
export const moved = { data: { issueUpdate: { success: true } } };
export const commented = { data: { commentCreate: { success: true } } };

/** A create's variables, the `rest` of them, but for the `id` it names itself by, which is new on every run (HEY-272). */
export const withoutId = ({ id, ...rest }: Record<string, unknown>): Record<string, unknown> => (assert.equal(typeof id, "string"), rest);

const DONE_STATE = { id: "s-done", type: "completed", name: "Done" };

/**
 * A ticket Linear holds in Done (`s-done`), whose team has In Progress and Todo, with the history `moves` give.
 * @param moves the history entries Linear gives the ticket
 * @param state the state the ticket is in, Done by default
 */
export const completedWith = (moves: unknown[], state = DONE_STATE) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state, team: { states: { nodes: [{ id: "s-todo", name: "Todo", type: "unstarted" }, { id: "s-progress", name: "In Progress", type: "started" }, { id: "s-done", name: "Done", type: "completed" }] } },
  history: { nodes: moves },
}] } } });
export const move = (createdAt: string, over: Record<string, unknown> = {}) => ({ createdAt, toState: { id: "s-done" }, fromState: { id: "s-progress", name: "In Progress" }, actor: null, botActor: null, ...over });
export const GITHUB_BOT = { name: "GitHub", type: "github" };

export const claimed = (id: string, ...comments: TimedComment[]) => ({ data: { issues: { nodes: [{ id, comments: { nodes: comments } }] } } });
export const claimComment = (claimant: string, createdAt: string) => ({ body: `atomaut: claimed by ${claimant}`, createdAt });

const SAM_REVIEWER = { user: { name: "Sam Reviewer" } };

/**
 * One comment as Linear answers it, written by a person of the workspace unless `who` says otherwise.
 * @param body the comment's text
 * @param createdAt when the comment was written, as an ISO time
 * @param who the author's fields, a person of the workspace by default
 */
export const linearComment = (body: string, createdAt: string, who: Record<string, unknown> = SAM_REVIEWER) => ({ body, createdAt, user: null, externalUser: null, botActor: null, ...who });
export const commentPage = (nodes: unknown[], next: string | null) => ({ nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } });

/**
 * A Linear that answers GraphQL from `pages` in order, and recording every request.
 * @param pages the answers Linear gives to GraphQL requests, in order
 * @param uploads the answer each upload address gives, by its url
 */
export function linear(pages: unknown[], uploads: Record<string, UploadAnswer> = {}) {
  const requests: RecordedRequest[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    requests.push({ url, init });
    if (url === LINEAR_API) return Response.json(pages.shift(), { status: 200 });
    const upload = uploads[url] ?? { status: 404 };
    return new Response(upload.body ?? "", { status: upload.status, headers: { "content-type": upload.type ?? "image/png" } });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}
