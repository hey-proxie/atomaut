// @ts-check
/**
 * What a pull request body is compared by, to tell whether it changed since a review was started with it (HEY-363).
 */
import { createHash } from "node:crypto";

/**
 * The sha256 of the body's non-blank lines, the ends trimmed, so a change of spacing alone, which a re-review's brief would show nothing of, is no change. PURE.
 * @param body the pull request's body
 */
export function bodyDigest(body: string): string {
  const said = body.trim().split("\n").filter((line) => line.trim() !== "");
  return createHash("sha256").update(said.join("\n")).digest("hex");
}
