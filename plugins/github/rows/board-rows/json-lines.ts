/** The one-object-per-line output of a paginated `--jq` read. */

/**
 * Parses the one-JSON-object-per-line output `--paginate` prints for a `--jq` that emits objects.
 *
 * @param text the output to parse
 */
export function jsonLines<Line>(text: string): Line[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
}
