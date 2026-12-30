/** One query posted to a store, given up after its own time and read no further than the door's limit. */
import type { ReadText, StoreAnswer, StorePostInput } from "./door.types.ts";

/**
 * The store's answer to `body` at `url`, with the time of `limits` passed as the store's own `timeout` too. Past `limits.storeBytes` the rest is not read, and `isStopped` says so.
 * THROWS when the store does not answer before `signal` or the query's own time.
 */
export async function postedToStore({ url, body, signal, limits }: StorePostInput): Promise<StoreAnswer> {
  const fields = new URLSearchParams(body);
  fields.set("timeout", `${Math.ceil(limits.queryMs / 1000)}s`);
  const response = await fetch(url, { method: "POST", body: fields, signal: AbortSignal.any([signal, AbortSignal.timeout(limits.queryMs)]) });
  return { response, ...(await readUpTo(response, limits.storeBytes)) };
}

/** The first `most` bytes of the body of `response` as text, and whether there was more. Leaving the loop early cancels the body. */
export async function readUpTo(response: Response, most: number): Promise<ReadText> {
  const chunks: Uint8Array[] = [];
  const body = response.body ?? [];
  let size = 0;
  for await (const chunk of body) {
    size = added(chunks, chunk, size);
    if (size > most) break;
  }
  return { text: Buffer.concat(chunks).subarray(0, most).toString("utf8"), isStopped: size > most };
}

/** Puts `chunk` behind `chunks`, and returns their `size` with it. */
function added(chunks: Uint8Array[], chunk: Uint8Array, size: number): number {
  chunks.push(chunk);
  return size + chunk.length;
}
