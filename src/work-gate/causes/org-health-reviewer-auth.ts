import { readFileSync } from "node:fs";
import type { ReviewerRegistry, TextFileReader } from "../org-health-reviewer-auth.types.ts";

/**
 * The instances `wake.ts` started, from the registry file. `{}` for a missing file (nothing was started) AND for
 * one that will not parse -- the second is a lost reading, so it is never confused with an instance that FAILED.
 *
 * @param path the registry file
 * @param read the file reader, `readFileSync` by default
 */
export function readReviewerRegistry(path: string, read: TextFileReader = readFileSync): ReviewerRegistry {
  try {
    const parsed = JSON.parse(read(path, "utf8"));
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
