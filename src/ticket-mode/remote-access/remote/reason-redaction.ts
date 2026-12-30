// @ts-check
/** What a failure's reason is cut to before it is logged or shown: one short line, with nothing shaped like a key or a token. */

const REASON_CHARS = 300;

/**
 * `text` with anything shaped like a key or a token cut out, kept to one short line.
 * A reason that came from the remote is cut of anything shaped like a key before it is shown. It cuts 32 or more hex digits (a board key), or a run of 32 or more with a digit in it (a token), and never a word such as ssh's `channel_setup_fwd_listener_tcpip`.
 * @param text the text to cut
 */
export function redact(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).findLast((part) => part !== "") ?? "";
  return line.replaceAll(/[0-9a-fA-F]{32,}|(?=[A-Za-z_-]*[0-9])[0-9A-Za-z_-]{32,}/g, "[redacted]").slice(0, REASON_CHARS);
}
