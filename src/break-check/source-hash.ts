/** A short name for a file's text, to tell whether it is still the text a fault was placed in. PURE. */
import { createHash } from "node:crypto";

export const sourceHashOf = (text: string): string => createHash("sha256").update(text).digest("hex");
