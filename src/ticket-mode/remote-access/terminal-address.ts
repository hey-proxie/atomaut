/**
 * The terminal address a remote reports for its terminal service, and the address the page is given for it. A loopback address on the remote
 * is moved to the port here that a tunnel forwards to it.
 */

const LOOPBACK_ORIGIN = /^(https?):\/\/(?:127\.0\.0\.1|localhost)(?::(\d{1,5}))?(?=[/?#]|$)/;
export const WEB_ADDRESS = /^https?:\/\//i;

/**
 * The terminal address the page is given for a remote: one on the remote's loopback moved to `local`, the port here that the tunnel forwards
 * to it. One on the remote's loopback with no tunnel, or one that is not an http address, is null, so the page shows no link.
 * @param template the terminal address the remote gives
 * @param local the port here that the tunnel forwards the terminal to, or null when there is no tunnel
 */
export function localTerminal(template: string | null, local: number | null): string | null {
  if (template === null || !WEB_ADDRESS.test(template)) return null;
  if (!LOOPBACK_ORIGIN.test(template)) return template;
  if (local === null || terminalPort(template) === null) return null;
  return template.replace(LOOPBACK_ORIGIN, (_, scheme: string) => `${scheme}://127.0.0.1:${local}`);
}

/**
 * The remote port a terminal address serves on when it is on the remote's own loopback, and so needs a tunnel. Null otherwise.
 * @param template the terminal address, or null
 */
export function terminalPort(template: string | null): number | null {
  const match = template === null ? null : LOOPBACK_ORIGIN.exec(template);
  if (match === null) return null;
  const port = match[2] === undefined ? (match[1] === "https" ? 443 : 80) : Number(match[2]);
  return port >= 1 && port <= 65_535 ? port : null;
}
