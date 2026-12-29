/**
 * Reads GraphQL's own `errors` out of a code host's answer, so a refusal names the cause that GraphQL gave rather than the bare exit failure.
 * It parses text only and runs no command.
 */
import { isShaped } from "../trace/shaped.ts";
import type { ErrorAnswer, FailedRun, GraphqlError, RawGraphqlError } from "./graphql-error-reading.types.ts";

/**
 * `execFileSync` throws on a non-zero exit, but `gh api graphql` still writes the full response body --
 * `errors` included -- to stdout first, and Node's thrown error carries it verbatim on `.stdout`. So a non-zero exit
 * does not lose the API's answer, only nobody had read it yet. It returns `null` rather than throwing, so the caller
 * falls back to the plain exit failure instead of inventing a cause.
 * @param failure the thrown value from a failed `run()` call
 */
export function graphqlErrorFromFailedRun(failure: unknown): string | null {
  const stdout = isShaped<FailedRun>(failure) ? failure.stdout : undefined;
  if (typeof stdout !== "string" || stdout.length === 0) return null;
  const errors = graphqlErrors(parsedJsonOrNull(stdout));
  return errors ? describeGraphqlErrors(errors) : null;
}

function parsedJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * One `type: message (path)` line per error, joined: the string every refusal below actually prints.
 * @param errors the errors GraphQL returned
 */
export function describeGraphqlErrors(errors: GraphqlError[]) {
  return errors.map((error) => `${error.type}${error.path ? ` (${error.path})` : ""}: ${error.message}`).join("; ");
}

/**
 * Extracts GraphQL's own `errors` array from a parsed response, if present. Its `type`, `message` and `path` tell apart
 * causes (no permission, wrong project id, user-vs-org shape, a rejected query) that otherwise read as the same
 * unactionable "could not read Project N items".
 * @param parsed the parsed response body, of any shape
 */
export function graphqlErrors(parsed: unknown): GraphqlError[] | null {
  const errors = isShaped<ErrorAnswer>(parsed) ? parsed.errors : undefined;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  return errors.map(graphqlErrorOf);
}

function graphqlErrorOf(entry: unknown): GraphqlError {
  const error: RawGraphqlError = isShaped<RawGraphqlError>(entry) ? entry : {};
  return {
    type: typeof error.type === "string" ? error.type : "UNKNOWN",
    message: typeof error.message === "string" ? error.message : JSON.stringify(entry).slice(0, 200),
    path: Array.isArray(error.path) ? error.path.join(".") : null,
  };
}
