/** One query posted to a store, given up after its own time and read no further than the door's limit. */
import type { StoreAnswer, StorePostInput } from "./door.types.ts";

/**
 * The store's answer to `body` at `url`, with the time limit passed as the store's own `timeout` too. Past `limits.storeBytes` the rest is not read, and `isStopped` says so.
 * THROWS when the store does not answer before `signal` or the query's own time.
 */
export async function postedToStore({ url, body, signal, limits }: StorePostInput): Promise<StoreAnswer> {
  const fields = new URLSearchParams(body);
  fields.set("timeout", `${Math.ceil(limits.queryMs / 1000)}s`);
  const response = await fetch(url, { method: "POST", body: fields, signal: AbortSignal.any([signal, AbortSignal.timeout(limits.queryMs)]) });
  return { response, ...await readUpTo(response, limits.storeBytes) };
}

/** The first `most` bytes of the body of `response` as text, and whether there was more. */
async function readUpTo(response: Response, most: number): Promise<{ text: string; isStopped: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the body.
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > most) return { text: Buffer.concat(chunks).subarray(0, most).toString("utf8"), isStopped: true };
  }
  return { text: Buffer.concat(chunks).toString("utf8"), isStopped: false };
}
