/** module: one text as one word of a shell command. */

/** `value` in single quotes, which every shell reads as written: no `~`, `$` or space in it means anything. */
export const singleQuoted = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;
