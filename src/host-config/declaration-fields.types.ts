/** The detail a refusal is made with: the file the value came from, and the error it wraps, if any. */
export type RefusalDetail = { source: string; cause?: unknown; };

/** The object that holds a field, the field's name, the path to that object and the file the value came from. */
export type FieldLookup = { from: Record<string, unknown>; name: string; at: string; source: string; };

/** Reads a file's text the way `node:fs` `readFileSync` takes its path and encoding. */
export type ReadDeclarationFile = (path: string, encoding: "utf8") => string;

/** Turns a declaration's text into the declaration, given the text's source for refusals. */
export type ParseDeclaration<T> = (text: string, source: string) => T;
