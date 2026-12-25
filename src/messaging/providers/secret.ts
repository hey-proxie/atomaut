import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { inspect } from "node:util";

import type { Stats } from "node:fs";

import type { AnyAsyncFunction, ErrorWithCode, Secret, SecretFileRefusalOptions, SecretReaderOptions } from "./secret.types.ts";

import { describeError, redact } from "../ledger/ledger.ts";

const REDACTED = "<redacted>";
const SECRET_MODE = 0o600;
const MODE_MASK = 0o777;
const WHITESPACE = /\s/;

/** A secret file that is not safe to read, or cannot be. The message names a path, a mode and an owner and nothing it read. */
export class SecretFileRefusal extends Error {
  path: string;

  constructor(path: string, reason: string, options: SecretFileRefusalOptions = {}) {
    super(`${path}: ${reason}`, options);
    this.name = "SecretFileRefusal";
    this.path = path;
  }
}

/**
 * The permission bits as four octal digits, `0644`.
 * @param mode a file's mode from fstat, whose type bits are left out
 */
const formatMode = (mode: number): string => (mode & MODE_MASK).toString(8).padStart(4, "0");

/** The running user's uid, or -1 where there is none (Windows), which no file is owned by. */
const runningUid = () => process.getuid?.() ?? -1;

/**
 * Read a secret file, or refuse. The file must be a regular file (not a symlink), owned by the running user, with mode exactly 0600.
 * A unit names the file, so the token is never put in argv, an environment variable or a unit file.
 * @param path the secret file to read
 * @param options the reader's settings, of which the owner is the one field
 * @param options.uid the owner the file must have: the running user's, unless a test stands in for another
 */
export function readSecretFile(path: string, { uid = runningUid() }: SecretReaderOptions = {}): Secret {
  const descriptor = openChecked(path, uid);
  try {
    return createSecret(tokenFrom(path, readFileSync(descriptor, "utf8")));
  } finally {
    closeSync(descriptor);
  }
}

/**
 * The descriptor of a secret file that has passed every check, or a refusal. The checks run on the descriptor, before any read.
 * Returns an open descriptor the caller must close.
 * Opening without following links and checking with fstat leaves no gap for a path to be swapped for a symlink in between.
 * @param path the secret file to open
 * @param uid the owner the file must have
 */
function openChecked(path: string, uid: number): number {
  const descriptor = openWithoutFollowing(path);
  return checkedOrClosed(descriptor, path, uid);
}

function checkedOrClosed(descriptor: number, path: string, uid: number): number {
  try {
    refuseUnsafe(path, fstatSync(descriptor), uid);
    return descriptor;
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
}

function openWithoutFollowing(path: string): number {
  try {
    return openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    throw openRefusal(path, error);
  }
}

function openRefusal(path: string, cause: unknown): SecretFileRefusal {
  const code = (cause as ErrorWithCode).code;
  const reason = code === "ELOOP" ? "it is a symbolic link, and a secret is read from the file itself" : `it cannot be opened (${code ?? "unknown error"})`;
  return new SecretFileRefusal(path, reason, { cause });
}

function refuseUnsafe(path: string, stats: Stats, uid: number) {
  if (!stats.isFile()) throw new SecretFileRefusal(path, "it is not a regular file");
  if (stats.uid !== uid) {
    throw new SecretFileRefusal(path, `it is owned by uid ${stats.uid}, not the running user (uid ${uid}); refusing to read it`);
  }
  if ((stats.mode & MODE_MASK) !== SECRET_MODE) {
    throw new SecretFileRefusal(path, `it has mode ${formatMode(stats.mode)}, not ${formatMode(SECRET_MODE)}; refusing to read it (chmod 600)`);
  }
}

/**
 * The token's text from what the file held. NEVER quotes the content: a file that is wrong is described by its shape.
 * @param path the secret file, named in a refusal
 * @param content what the file holds
 */
function tokenFrom(path: string, content: string): string {
  const token = content.trim();
  if (token === "") throw new SecretFileRefusal(path, "it is empty");
  if (WHITESPACE.test(token)) throw new SecretFileRefusal(path, "it holds more than one word or line; a token file holds the token alone");
  return token;
}

/**
 * Wraps a token so it cannot leak by accident: String, JSON and inspect all show `<secret>`, so a token in a log line or a failed assertion does not take its value with it. An empty value is refused because `scrub` would split between every character.
 * @param value the token's text
 */
export function createSecret(value: string): Secret {
  if (typeof value !== "string" || value === "") throw new TypeError("a secret is a non-empty string");
  const secret = {
    reveal: () => value,
    scrub:(text: string) => redact(text.split(value).join(REDACTED)),
    toString: () => "<secret>",
    toJSON: () => "<secret>",
    [inspect.custom]: () => "<secret>",
  };
  return Object.freeze(secret);
}

/**
 * What `readSecretFile` would say about this file's permissions, WITHOUT reading it: `messaging:check` makes no network call and has no
 * business holding the token. `null` means the file would be read.
 * Returns the refusal's message, or null.
 * @param path the secret file to judge
 * @param options the reader's settings, of which the owner is the one field
 * @param options.uid the owner the file must have, the running user's by default
 */
export function secretFileProblem(path: string, { uid = runningUid() }: SecretReaderOptions = {}): string | null {
  try {
    closeSync(openChecked(path, uid));
    return null;
  } catch (error) {
    if (error instanceof SecretFileRefusal) return error.message;
    throw error;
  }
}

/**
 * A `fetch` whose failures cannot carry the secret. The thrown error holds ONE scrubbed line (the whole `cause` chain flattened, as
 * `describeError` does) and no `cause`: a chained error would keep the original, URL and token intact, one property away.
 * A failed fetch quotes the request URL, and Telegram's URL carries the token as `/bot<token>/`.
 * @param fetchImpl the fetch to wrap
 * @param secret the token whose value is removed from what it throws
 */
export function redactingFetch<F extends AnyAsyncFunction>(fetchImpl: F, secret: Secret): F {
  return (async (...arguments_: Parameters<F>) => {
    try {
      return await fetchImpl(...arguments_);
    } catch (error) {
      throw redactedError(error, secret);
    }
  }) as F;
}

/** The error a failed fetch throws instead of the original: its message is scrubbed, and its name says what it is. */
class RedactedFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RedactedFetchError";
  }
}

function redactedError(error: unknown, secret: Secret): Error {
  return new RedactedFetchError(secret.scrub(describeError(error)));
}
