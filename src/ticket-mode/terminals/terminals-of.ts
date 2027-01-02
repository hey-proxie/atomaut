/** Where a caller gets its terminals (HEY-697). */
import { herdrTerminals } from "./herdr-terminals.ts";
import type { TerminalHost } from "./herdr-terminals.types.ts";
import type { Terminals } from "./index.types.ts";

/**
 * The host's own implementation when it brings one, and otherwise herdr's over that host's own herdr calls, made anew so that a host whose calls were replaced is asked at the new ones.
 * @param host a pool's context, or a smaller host
 */
export const terminalsOf = (host: TerminalHost): Terminals => host.terminals ?? herdrTerminals(host);
