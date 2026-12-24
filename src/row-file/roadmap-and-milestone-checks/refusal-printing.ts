/**
 * How a refusal of this tool is printed: one line on stderr, and the exit code 1 that every refusal returns.
 */

/**
 * @param message the refusal's text, without its line end
 * @returns the exit code of a refusal
 */
export function printRefusal(message: string): number {
  process.stderr.write(`${message}\n`);
  return 1;
}
