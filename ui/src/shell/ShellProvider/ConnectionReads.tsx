import type { ConnectionReadsProps, ShellValue } from "../ShellProvider.types.ts";
import { ShellContext } from "./shell-context.ts";
import { connectionValue, projectsValue, readsValue, scopesValue } from "./shell-value.ts";
import { useConnectionState } from "./use-connection-state.ts";

/**
 * The reads of one connection. It is keyed by the connection, so a switch drops every read and every choice made on the other instance. While the Updating screen shows, the queue is polled every POLL_MS rather than on the backoff of up to 60 s, so the page returns within one poll of the instance.
 * The Updating screen starts from what the instance itself answers here, not from a queue the tab kept. The new-ticket requests are polled for as long as the shell is, so the bell on every page has them. Reads beside the tickets wait for a live answer, since the last data of an unreachable connection is no reason to ask for more; the kept tickets and config are not asked for, as the instance works the parents out from the tickets it listed.
 * @param props the connection's inputs and the shell's actions.
 * @param props.listing the connections file as it was last read.
 * @param props.connection the instance these reads go to, or null when there is none.
 * @param props.switchConnection chooses another connection by name.
 * @param props.retryConnections reads the connections file again.
 * @param props.fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 * @param props.reload a test's stand-in for the page reload, or undefined to reload the page.
 * @param props.children the page or pages inside the shell.
 */
export function ConnectionReads({ children, ...inputs }: ConnectionReadsProps) {
  const state = useConnectionState(inputs);
  const value: ShellValue = { ...connectionValue(inputs, state), ...readsValue(state), ...scopesValue(state), ...projectsValue(state) };
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}
