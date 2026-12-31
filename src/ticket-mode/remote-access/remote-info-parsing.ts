/**
 * What a remote instance reports about itself: the output of `ticket:remote-info`, read into its port, its key and its terminal address, and the
 * `Unreachable` error a remote that cannot be reached is given.
 */
import type { RemoteInfo } from "./remote-info-parsing.types.ts";
import { WEB_ADDRESS } from "./terminal-address.ts";

/** A remote that cannot be reached now, and why, in words a person can act on. */
export class UnreachableError extends Error {
  override name = "UnreachableError";
}

const KEY_SHAPE = /^[0-9a-f]{48}$/;

/**
 * What `ticket:remote-info` printed, read from its last line, so a login message a shell prints first is passed over. A terminal that is not
 * an http address is dropped. THROWS a reason that never quotes the output, which holds the key.
 * @param stdout what the remote's `ticket:remote-info` printed
 */
export function parseRemoteInfo(stdout: string): RemoteInfo {
  const value = jsonOfLastLine(stdout);
  const { port, key, terminal } = (value ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(port) || (port as number) < 1 || (port as number) > 65_535) throw new UnreachableError("atomaut ticket:remote-info there gave no port");
  if (typeof key !== "string" || !KEY_SHAPE.test(key)) throw new UnreachableError("atomaut ticket:remote-info there gave no board key");
  return { port: port as number, key, terminal: typeof terminal === "string" && WEB_ADDRESS.test(terminal) ? terminal : null };
}

function jsonOfLastLine(stdout: string): unknown {
  try {
    return JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
  } catch {
    throw new UnreachableError("atomaut ticket:remote-info there printed something that is not JSON: is that machine's atomaut older than this one?");
  }
}
