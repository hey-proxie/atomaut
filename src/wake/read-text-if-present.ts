/**
 * The delivery ledger: the lines that record each wake's delivery, the reads that say which causes still count, and the escalation and run marks written beside them.
 */
import { thrownFields } from "../lib/thrown.ts";
import type { ReadText } from "./read-text-if-present.types.ts";

/**
 * The file's text, or `null` when the file is absent, which every reader here takes as an empty ledger. Any other read error is thrown.
 * @param path the file's path
 * @param read how the file is read
 */
export function readTextIfPresent(path: string, read: ReadText): string | null {
  try {
    return String(read(path, "utf8"));
  } catch (error) {
    if (thrownFields(error).code === "ENOENT") return null;
    throw error;
  }
}
