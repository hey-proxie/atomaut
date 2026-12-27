/**
 * The level a program states for a line it logs (HEY-364): the line ends ` level=info`, ` level=warn` or ` level=error`, and the monitoring rules believe it instead of searching its words (`host/monitoring/vector/vector.yaml.in`).
 * @module
 */
import type { Level } from "./level-line.types.ts";


/** `words` with its line breaks joined, so that what is put at its end stays on the line that says what happened. PURE. */
export const oneLine = (words: string): string => words.replaceAll(/\s*\n\s*/g, " ");

/** `words` as one line that ends with the `level` it states. PURE. */
export const levelLine = (words: string, level: Level): string => `${oneLine(words)} level=${level}`;
