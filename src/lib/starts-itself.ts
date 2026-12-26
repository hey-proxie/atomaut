/**
 * Whether a source file does something when node starts it: it is a script, or a statement at its top level runs.
 * A module that only declares and exports loads, does nothing and exits 0, so a caller that starts it by mistake sees a success.
 * It reads the text and never runs it. When in doubt it answers yes, since a file wrongly named here would send a person after nothing.
 * @param source the file's text
 * @returns false only for a file that exports and does nothing else
 */
export function startsItself(source: string): boolean {
  if (source.startsWith("#!") || !/^export\b/m.test(source)) return true;
  return /^(?:if|for|while|try|switch|await|void|process)\b|^[\w$][\w$.]*\(/m.test(source);
}
