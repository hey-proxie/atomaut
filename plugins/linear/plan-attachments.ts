/**
 * Attaching a plan's files to a ticket and detaching them again: the upload of each file to Linear, its attachment to the ticket, and the deletion of an upload.
 */
import type { NonSharedBuffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { answered, type Client, send } from "./call-send.ts";
import { issue, noSuchTicket, query } from "./graphql-requests.ts";
import { ATTACHMENTS, UPLOAD_ORIGIN, uploadsIn } from "./ticket-fields.ts";
import type { Attachments } from "./ticket-fields.types.ts";
import { BEFORE_PLANNING, moveTo, STATEFUL } from "./ticket-states.ts";
import type { Stateful } from "./ticket-states.types.ts";

/** What attaching a plan reads of its ticket: its id, its state's type, its team's states, and the files already attached. */
type Planning = Stateful & Attachments;

/** Linear's answer to a request to upload a file: where to PUT it, with which headers, and the address it is then read from. */
type Upload = { fileUpload: { success: boolean; uploadFile: { uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[] } | null } };

type UploadTarget = NonNullable<Upload["fileUpload"]["uploadFile"]>;

export async function attachPlanTo(client: Client, { identifier, files, state }: Readonly<{ identifier: string; files: readonly string[]; state: string | null }>): Promise<string | null> {
  const found = await issue<Planning>(client, identifier, `${STATEFUL} ${ATTACHMENTS}`);
  if (found === null) throw noSuchTicket(identifier);
  const attached = new Set(uploadsIn(found).map(({ title }) => title));
  for (const path of files) {
    const title = basename(path);
    if (!attached.has(title)) await attachFile(client, { issueId: found.id, path, title });
  }
  return state === null ? null : (await moveTo(client, { identifier, found, state, from: BEFORE_PLANNING })).note;
}

/** Upload the markdown file at `path` and attach it to the ticket `issueId` under `title`.
 * The file goes to the storage address Linear signed, without the key: the signature is the permission.
 * @param client the Linear client
 * @param file the ticket's id, the file to upload and the name the attachment gets
 * @param file.issueId the ticket's id
 * @param file.path the file to upload
 * @param file.title the name the attachment gets
 */
async function attachFile(client: Client, { issueId, path, title }: Readonly<{ issueId: string; path: string; title: string }>): Promise<void> {
  const body = readFileSync(path);
  const { uploadUrl, assetUrl, headers } = await requestUpload(client, { title, size: body.length });
  await putUpload(client, { uploadUrl, headers, body, title });
  await attachUpload(client, { issueId, assetUrl, title });
}

async function requestUpload(client: Client, { title, size }: Readonly<{ title: string; size: number }>): Promise<UploadTarget> {
  const { fileUpload }: Upload = await query(client,
    "mutation($contentType: String!, $filename: String!, $size: Int!) { fileUpload(contentType: $contentType, filename: $filename, size: $size) { success uploadFile { uploadUrl assetUrl headers { key value } } } }",
    { contentType: "text/markdown", filename: title, size });
  if (!fileUpload.success || fileUpload.uploadFile === null) throw new Error(`Linear would not take the upload of ${title}`);
  return fileUpload.uploadFile;
}

async function putUpload(client: Client, { uploadUrl, headers, body, title }: Readonly<{ uploadUrl: string; headers: UploadTarget["headers"]; body: NonSharedBuffer; title: string }>): Promise<void> {
  const put = await send(client, { url: uploadUrl, init: { method: "PUT", body, headers: { "Content-Type": "text/markdown", "Cache-Control": "public, max-age=31536000",
    ...Object.fromEntries(headers.map(({ key: name, value }) => [name, value])) } } });
  if (!put.ok) throw answered(`the upload of ${title} was refused (${put.status})`, put.status);
}

async function attachUpload(client: Client, { issueId, assetUrl, title }: Readonly<{ issueId: string; assetUrl: string; title: string }>): Promise<void> {
  const { attachmentCreate }: { attachmentCreate: { success: boolean } } = await query(client,
    "mutation($issueId: String!, $url: String!, $title: String!) { attachmentCreate(input: { issueId: $issueId, url: $url, title: $title }) { success } }",
    { issueId, url: assetUrl, title });
  if (!attachmentCreate.success) throw new Error(`Linear did not attach ${title}`);
}

/**
 * Delete the ticket's uploads titled `titles`. Only an upload is touched, as a plan's file is one, and a pull request link or a person's own upload under another title is left alone.
 * A title the ticket does not have is skipped, so an attempt that was cut off can be repeated.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param titles the titles of the uploads to delete
 */
export async function detachPlanOf(client: Client, identifier: string, titles: readonly string[]): Promise<void> {
  const found = await issue<{ attachments: { nodes: { id: string; url: string; title: string }[] } }>(client, identifier, "attachments(first: 50) { nodes { id url title } }");
  if (found === null) throw noSuchTicket(identifier);
  const named = new Set(titles);
  for (const { id, url, title } of found.attachments.nodes) {
    if (url.startsWith(UPLOAD_ORIGIN) && named.has(title)) await deleteAttachment(client, id, `${title} from ${identifier}`);
  }
}

/** Deletes with `client` the attachment `id`, which `what` names for the error when Linear does not remove it.
 * @param client the Linear client
 * @param id the attachment's id
 * @param what the attachment's name, for the error
 */
async function deleteAttachment(client: Client, id: string, what: string): Promise<void> {
  const { attachmentDelete }: { attachmentDelete: { success: boolean } } = await query(client, "mutation($id: String!) { attachmentDelete(id: $id) { success } }", { id });
  if (!attachmentDelete.success) throw new Error(`Linear did not remove ${what}`);
}
