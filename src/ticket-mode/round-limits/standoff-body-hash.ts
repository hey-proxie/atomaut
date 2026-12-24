import { createHash } from "node:crypto";

/**
 * The hash of a description, trimmed: a description edited only at its ends is the same description. The board writes it when a round begins and the Stop hook compares it, so both hash the same text.
 * @param body the pull request's description to hash
 */
export const bodyHash = (body: string): string => createHash("sha256").update(body.trim()).digest("hex");
