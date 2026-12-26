/** One attachment a ticket holds: its address and its title. */
export type UploadedAttachment = { url: string; title: string };

/** A completed state a team has, with its position in the workflow. */
export type CompletedState = { id: string; name: string; position: number };

/** A recorded call, read for the request it sent. */
export type RecordedCall = { init: RequestInit };

/** A GraphQL request as it was sent, read back: its query text and its variables. */
export type GraphqlRequest = { query: string; variables: Record<string, unknown> };

/** A comment on a ticket as Linear answers it: its text and when it was written. */
export type TimedComment = { body: string; createdAt: string };

/** The answer an upload address gives: its status, and its body and content type when it has them. */
export type UploadAnswer = { status: number; body?: string; type?: string };

/** A request a recording fetch was sent: the address it went to, and its init. */
export type RecordedRequest = { url: string; init: RequestInit };
