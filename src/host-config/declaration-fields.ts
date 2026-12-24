/**
 * How the fields of a host declaration are read, and how a refusal names the field it refuses: a required field is refused when it is missing or of the wrong shape, an optional one when it is present and wrong.
 * A leaf: it imports only `node:path`, so every reader in `host-config/` can share it without a cycle.
 */
import { isAbsolute } from "node:path";

/** A refusal that names the field, so a test can tell WHICH rule fired. */
export class HostConfigRefusal extends Error {
  field: string;
  source: string;
  /**
   * @param field the field the refusal names
   * @param why what is wrong with it
   * @param detail where the refusal comes from, and the error it wraps
   * @param detail.source the file the value came from
   * @param detail.cause the error this refusal wraps, if any
   */
  constructor(field: string, why: string, detail: { source: string; cause?: unknown; }) {
    super(`${detail.source}: \`${field}\` ${why}`, detail);
    this.name = "HostConfigRefusal";
    this.field = field;
    this.source = detail.source;
  }
}

/** @param value @returns {value is Record<string, unknown>} */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const describe = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "a list" : typeof value);

/**
 * Reads a declaration file and parses it. A file that cannot be read is REFUSED naming the path.
 * @param path the declaration's file path
 * @param read the function that reads the file's text
 * @param parse the function that turns the text into the declaration
 */
export function readDeclaration<T>(path: string, read: (path: string, encoding: "utf8") => string, parse: (text: string, source: string) => T): T {
  return parse(readDeclarationText(path, read), path);
}

/**
 * Reads the declaration's text from `path` with `read`. A file that cannot be read is REFUSED naming the path.
 * @param path the declaration's file path
 * @param read the function that reads the file's text
 */
export function readDeclarationText(path: string, read: (path: string, encoding: "utf8") => string): string {
  try {
    return read(path, "utf8");
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "the declaration cannot be read", { source: path, cause });
  }
}

/**
 * Parses a declaration's JSON text. Text that is not JSON is REFUSED, naming the source, with the parser's error as its cause.
 * @param text the declaration's JSON text
 * @param source where the text came from, for refusals
 */
export function parseDeclarationJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new HostConfigRefusal("(file)", "it is not valid JSON", { source, cause });
  }
}

/**
 * @param field the object that holds the field, and the field's name, the path to the object and the file the value came from
 * @param field.from the object that holds the field
 * @param field.name the field to read
 * @param field.at the path to the object, for refusals
 * @param field.source the file the value came from
 * @returns the list, as the raw values
 */
export function requiredList({ from, name, at, source }: { from: Record<string, unknown>; name: string; at: string; source: string; }): unknown[] {
  const value = from[name];
  if (!Array.isArray(value)) {
    const why = Object.hasOwn(from, name) ? `it must be a list, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, { source });
  }
  return value;
}

/**
 * A path that MAY be absent, and is refused like a required one when it is there: `null` or `""` is a mistake, not "absent".
 * @param field the object that may hold the path, and the field's name, the path to the object and the file the value came from
 * @param field.from the object that may hold the path
 * @param field.name the field that may hold it
 * @param field.at the path to the object, for refusals
 * @param field.source the file the value came from
 * @returns the path, or undefined when it is absent
 */
export function optionalPath({ from, name, at, source }: { from: Record<string, unknown>; name: string; at: string; source: string; }): string | undefined {
  return Object.hasOwn(from, name) ? requiredPath({ from, name, at, source }) : undefined;
}

/**
 * An ABSOLUTE path with no trailing slash, so `${path}/gh` is one spelling.
 * @param field the object that holds the path, and the field's name, the path to the object and the file the value came from
 * @param field.from the object that holds the path
 * @param field.name the field that holds it
 * @param field.at the path to the object, for refusals
 * @param field.source the file the value came from
 */
export function requiredPath({ from, name, at, source }: { from: Record<string, unknown>; name: string; at: string; source: string; }) {
  const value = requiredString({ from, name, at, source });
  const badPath = !isAbsolute(value) || (value.length > 1 && value.endsWith("/"));
  if (badPath) {
    throw new HostConfigRefusal(`${at}${name}`, `it must be an absolute path with no trailing slash, not ${JSON.stringify(value)}`, { source });
  }
  return value;
}

/**
 * @param field the object that holds the field, and the field's name, the path to the object and the file the value came from
 * @param field.from the object that holds the field
 * @param field.name the field to read
 * @param field.at the path to the object, for refusals
 * @param field.source the file the value came from
 */
export function requiredString({ from, name, at, source }: { from: Record<string, unknown>; name: string; at: string; source: string; }) {
  const value = from[name];
  if (typeof value !== "string") {
    const why = Object.hasOwn(from, name) ? `it must be a string, not ${describe(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, { source });
  }
  return value;
}

/**
 * @param entry the value that must be an object
 * @param at the path to the value, for refusals
 * @param source the file the value came from
 * @returns the object
 */
export function requiredObject(entry: unknown, at: string, source: string): Record<string, unknown> {
  if (!isObject(entry)) throw new HostConfigRefusal(at, `it must be an object, not ${describe(entry)}`, { source });
  return entry;
}
