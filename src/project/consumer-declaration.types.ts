import type { ConsumerFileReader } from "../closes-mismatch/consumer-declaration-check.types.ts";

/** One declaration line that was read: the consumer's repository, file and key, the value the key must hold, and where the line is. */
export type ConsumerDeclaration = {
  /** `owner/repo` of the consumer. */
  repo: string,
  /** The file in that repository, relative to its root. */
  path: string,
  /** A dotted path into the file's JSON. */
  key: string,
  /** What the key must hold, as the line wrote it. */
  value: string,
  /** 1-based line of the acceptance text it was read from. */
  line: number,
  /** The line as written, trimmed. */
  text: string,
};

/** A declaration line that began with the label and could not be read, with the reason. */
export type ConsumerDeclarationError = { line: number, text: string, reason: string };

/** Every declaration and every unreadable declaration line of one acceptance text. */
export type ConsumerDeclarations = { declarations: ConsumerDeclaration[], errors: ConsumerDeclarationError[] };

/** Where a declaration line is, for an error about it: its 1-based line and its text. */
export type LineAt = Pick<ConsumerDeclarationError, "line" | "text">;

/** The fields a declaration names, once its target and key are split out. */
export type DeclarationFields = Pick<ConsumerDeclaration, "repo" | "path" | "key" | "value">;

/** The target and key of a declaration line, with the value after the `=`. */
export type DeclarationTarget = { target: string, key: string, value: string };

/** What a key holds in a JSON value: the value when the key is there, or that it is absent. */
export type KeyRead = { found: true, value: unknown } | { found: false };

/** A reader of consumer files that records every file it is asked for, in order. */
export type ConsumerReading = { read: ConsumerFileReader; asked: string[] };
