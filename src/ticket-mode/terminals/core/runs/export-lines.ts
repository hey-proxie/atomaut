/**
 * The environment of a run's program (HEY-698), made by the board and inherited from nobody: `env -i` drops what hc's core holds, such as another
 * repository's credentials, and hc's own `env` stays empty, since hc writes it to disk.
 */
import { singleQuoted } from "../../../../lib/text/single-quoted.ts";

/** What of the board's own environment a run is given: the login, the locale, and what herdr's unit sets. All of it would hand a worker the board's keys. */
const FROM_THE_BOARD: ReadonlySet<string> = new Set([
  "HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "TZ", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS",
  "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
  "ATOMAUT_HOST", "ATOMAUT_HOME", "GH_CONFIG_DIR",
]);
const TERMINAL = { TERM: "xterm-256color", COLORTERM: "truecolor" };
const NAME = /^[A-Za-z_]\w*$/;

const isPassed = (name: string): boolean => FROM_THE_BOARD.has(name) || name.startsWith("LC_");

/** The shell lines that export a run's environment: the named list of the `board`'s, then the `order`'s, then the terminal's. */
export function exportLines(board: Readonly<Record<string, string | undefined>>, order: Readonly<Record<string, string>>): string {
  const passed = Object.entries(board).filter((each): each is [string, string] => each[1] !== undefined && isPassed(each[0]));
  const all = { ...Object.fromEntries(passed), ...order, ...TERMINAL };
  return Object.entries(all).map(([name, value]) => exportLine(name, value)).join("");
}

/** Export `value` as `name`. A name that is no shell name would be read as a command. */
function exportLine(name: string, value: string): string {
  if (!NAME.test(name)) throw new Error(`${JSON.stringify(name)} is no name of an environment variable`);
  return `export ${name}=${singleQuoted(value)}\n`;
}
