/** The calls that do nothing twice when asked twice: a lost answer to one is asked for again once, on a new connection (HEY-698). */
import { TerminalUnansweredError } from "../../unanswered.ts";
import { terminalOf, terminalsIn, textOf } from "../client/guards.ts";
import type { HcClient, HcMethod, HcTerminal } from "../client/index.types.ts";

export const listTerminals = async (client: HcClient, labels: Readonly<Record<string, string>>): Promise<readonly HcTerminal[]> =>
  terminalsIn(await askAgain(client, "terminal.list", { labels }));

export const getTerminal = async (client: HcClient, address: string): Promise<HcTerminal> =>
  terminalOf("terminal.get", await askAgain(client, "terminal.get", { terminal: address }));

export const readTerminal = async (client: HcClient, address: string): Promise<string> =>
  textOf(await askAgain(client, "terminal.read", { terminal: address, lines: 0 }));

export const killTerminal = async (client: HcClient, address: string): Promise<void> => {
  await askAgain(client, "terminal.kill", { terminal: address });
};

export const removeTerminal = async (client: HcClient, address: string): Promise<void> => {
  await askAgain(client, "terminal.rm", { terminal: address });
};

async function askAgain(client: HcClient, method: HcMethod, parameters: Readonly<Record<string, unknown>>): Promise<unknown> {
  try {
    return await client.call(method, parameters);
  } catch (error) {
    if (!(error instanceof TerminalUnansweredError)) throw error;
    return client.call(method, parameters);
  }
}
