// @ts-check
/** The ssh calls a tunnel is made of: their options and argv, and the read of the remote instance's port, key and terminal. */
import type { SshConnection } from "../connections.types.ts";
import type { Runner } from "../remote.types.ts";
import { parseRemoteInfo,UnreachableError } from "../remote-info-parsing.ts";
import type { RemoteInfo } from "../remote-info-parsing.types.ts";
import type { Exit } from "../remote-process-runs.types.ts";
import { redact } from "./reason-redaction.ts";
import type { TunnelArgvOptions } from "./ssh-commands.types.ts";

/**
 * The options every ssh call of this module gets. Both run with BatchMode and no TTY, so a password prompt fails rather than hangs.
 * With no connection sharing, agent or X11 forwarding, the person's ssh config cannot keep a forward alive past `stop`.
 */
const SSH_OPTIONS = ["-T", "-a", "-x", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ControlMaster=no", "-o", "ControlPath=none"];
const INFO_OPTIONS = [...SSH_OPTIONS, "-o", "ClearAllForwardings=yes"];
const TUNNEL_OPTIONS = ["-N", ...SSH_OPTIONS, "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
  "-o", "StreamLocalBindMask=0177"];
const INFO_MS = 30_000;

/**
 * Read `connection`'s port, key and terminal over ssh. THROWS `Unreachable` with why it cannot.
 * @param connection the ssh connection to read
 * @param runner the runner that runs ssh
 */
export async function readInfo(connection: SshConnection, runner: Runner): Promise<RemoteInfo> {
  const read = await runner.run(infoArgv(connection), INFO_MS);
  if (read.code !== 0) throw new UnreachableError(infoFailure(read));
  return parseRemoteInfo(read.stdout);
}

/**
 * The argv that reads the remote instance's port, key and terminal. The key comes back on stdout, never goes out on argv.
 * @param connection the ssh connection to read
 */
export function infoArgv(connection: SshConnection): string[] {
  return ["ssh", ...INFO_OPTIONS, "--", connection.ssh, `${connection.agentOrg} ticket:remote-info`];
}

/**
 * Why reading the remote's info failed, from how `ssh` ended.
 * @param exit how the ssh process ended
 */
function infoFailure(exit: Exit): string {
  if (exit.code === null) return "ssh did not answer in time";
  if (exit.code === 127) return "atomaut is not on the PATH of a non-interactive shell there: set agentOrg in the connection to its full path";
  const said = redact(exit.stderr);
  return said === "" ? `ssh exited ${exit.code}` : said;
}

/**
 * The argv of the tunnel: `socket` here to the remote instance, and `terminal`'s local port to its terminal service when it has one.
 * @param connection the ssh connection the tunnel goes through
 * @param options the tunnel's sockets and ports
 * @param options.socket the path of the Unix socket here that forwards to the instance
 * @param options.remote the port the instance serves on
 * @param options.terminal the local and remote ports of the terminal service, or null when it has none
 */
export function tunnelArgv(connection: SshConnection, options: TunnelArgvOptions): string[] {
  const { socket, remote, terminal } = options;
  const forwards = [`${socket}:127.0.0.1:${remote}`, ...(terminal === null ? [] : [`127.0.0.1:${terminal.local}:127.0.0.1:${terminal.remote}`])];
  return ["ssh", ...TUNNEL_OPTIONS, ...forwards.flatMap((forward) => ["-L", forward]), "--", connection.ssh];
}
