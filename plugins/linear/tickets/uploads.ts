/**
 * The uploads a ticket links and attaches: how each one is downloaded, and the name it is saved under.
 */
import { writeFileSync } from "node:fs";
import { extname, join } from "node:path";

import type { Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { send } from "../calls/call-send.ts";
import { issue } from "../calls/graphql-requests.ts";
import type { Client } from "../index.types.ts";
import { ATTACHMENTS, uploadsIn } from "./ticket-fields.ts";
import type { Attachments, Upload } from "./ticket-fields.types.ts";
import type { PendingUpload } from "./uploads.types.ts";

/** Linear stores uploads here, and only a request carrying the key may read one. */
const UPLOADS = /https:\/\/uploads\.linear\.app\/[^\s)"'<>]+/g;

/** A file name that is safe as it stands: no folder, and an extension. A plan's attachment title is one. */
const FILE_NAME = /^[\w.-]+\.\w{1,8}$/;

export async function downloadTicket(client: Client, ticket: Ticket, directory: string): Promise<string[]> {
  const linked = uploadLinks(ticket.description);
  const uploaded = await attachedUploads(client, ticket.key);
  const attached = uploaded.filter(({ url }) => !linked.includes(url));
  const files = [...linked.map((url) => ({ url, title: null })), ...attached];
  const paths: string[] = [];
  for (const [index, file] of files.entries()) {
    const path = await downloadUpload(client, { ...file, position: index + 1 }, directory);
    if (path !== null) paths.push(path);
  }
  return paths;
}

/** Saves the `upload`, fetched by `client`, in `directory` under its download name, and answers the path, or null when Linear's storage refuses it.
 * @param client the Linear client
 * @param upload the upload to save: its address, its attachment title, and its place in the list
 * @param directory the folder the file is saved in
 */
async function downloadUpload(client: Client, upload: PendingUpload, directory: string): Promise<string | null> {
  const response = await send(client, { url: upload.url, init: { headers: { Authorization: client.key } } });
  if (!response.ok) return null;
  const path = join(directory, downloadName(upload, response.headers.get("content-type") ?? ""));
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

/** Every Linear upload a description links to, once each, in the order they appear. PURE.
 * @param description the ticket's description text
 */
export function uploadLinks(description: string): string[] {
  return [...new Set(description.match(UPLOADS))];
}

/** The name the `position`th download is saved as: its attachment title when that names a file, or else `attachment-<position>` and an extension. PURE.
 * @param upload the upload that is saved
 * @param upload.position its place in the list of downloads, from 1
 * @param upload.url its address
 * @param upload.title the attachment's title, or null
 * @param contentType the response's content type
 */
export function downloadName({ position, url: link, title }: PendingUpload, contentType: string): string {
  if (title !== null && FILE_NAME.test(title)) return `attachment-${position}-${title}`;
  const extension = extname(new URL(link).pathname) || (contentType.startsWith("image/") ? `.${contentType.slice(6).split(";", 1)[0]}` : "");
  return `attachment-${position}${extension}`;
}

/** The uploads attached to a ticket.
 * @param client the Linear client
 * @param identifier the ticket's key
 */
async function attachedUploads(client: Client, identifier: string): Promise<Upload[]> {
  const found = await issue<Attachments>(client, identifier, ATTACHMENTS);
  return found === null ? [] : uploadsIn(found);
}
