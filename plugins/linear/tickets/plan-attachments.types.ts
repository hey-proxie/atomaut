import type { NonSharedBuffer } from "node:buffer";

import type { Attachments } from "./ticket-fields.types.ts";
import type { Stateful } from "./ticket-states.types.ts";

/** What attaching a plan reads of its ticket: its id, its state's type, its team's states, and the files already attached. */
export type Planning = Stateful & Attachments;

/** Linear's answer to a request to upload a file: whether it will take it, and where to PUT it. */
export type FileUploadAnswer = { fileUpload: { success: boolean; uploadFile: UploadTarget | null } };

/** Where a file is PUT to, with which headers, and the address it is then read from. */
export type UploadTarget = { uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[] };

/** The plan to attach to a ticket: its key, the files to attach and the state to move it to, if any. */
export type PlanRequest = Readonly<{ identifier: string; files: readonly string[]; state: string | null }>;

/** A file of a plan to upload to a ticket: the ticket's id, the path of the file and the name the attachment gets. */
export type PlannedFile = Readonly<{ issueId: string; path: string; title: string }>;

/** The size and name of a file to request an upload for. */
export type UploadRequest = Readonly<{ title: string; size: number }>;

/** The bytes of an upload, with the address and headers to PUT them to, and the name they go under. */
export type PutUpload = Readonly<{ uploadUrl: string; headers: UploadTarget["headers"]; body: NonSharedBuffer; title: string }>;

/** The attachment to create on a ticket from an uploaded file. */
export type AttachUpload = Readonly<{ issueId: string; assetUrl: string; title: string }>;

/** The answer of an attachment creation: whether Linear made it. */
export type AttachmentCreateAnswer = { attachmentCreate: { success: boolean } };

/** The attachments a ticket has, each with its id, url and title. */
export type TicketAttachments = { attachments: { nodes: { id: string; url: string; title: string }[] } };

/** The answer of an attachment deletion: whether Linear removed it. */
export type AttachmentDeleteAnswer = { attachmentDelete: { success: boolean } };
