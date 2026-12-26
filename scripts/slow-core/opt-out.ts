/** A test file's line that keeps its programs ending on time (HEY-441), for a test whose subject is how quickly one is ended: `// slow-core: no-late-end -- <reason>`. */
const LINE = /^[ \t]*\/\/ slow-core: no-late-end\b(.*)$/m;
const REASON = /^\s*--\s*\S/;

/**
 * Whether the file opts out of the late end; a line that gives no reason throws.
 * @param path the file, named in the error
 * @param text the file's text
 */
export function isOptedOut(path: string, text: string): boolean {
  const line = LINE.exec(text);
  if (line === null) return false;
  if (!REASON.test(line[1]!)) throw new Error(`${path}: \`// slow-core: no-late-end\` needs a reason: \`// slow-core: no-late-end -- <why its programs must end on time>\``);
  return true;
}
