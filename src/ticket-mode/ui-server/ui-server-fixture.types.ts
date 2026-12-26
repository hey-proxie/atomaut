import type { IncomingMessage, ServerResponse } from "node:http";
import type { TerminalMint } from "../remote-access/terminal-pair.types.ts";

/** The state folder of the last-known reads, and whether the instance is down. */
export type RememberingOptions = Readonly<{ stateDir: string; down: { value: boolean } }>;

/** The page's settings for {@link ui}, all optional. */
export type UiOptions = Readonly<{
  refusal?: string | null;
  sshFails?: boolean;
  mintTerminal?: () => Promise<TerminalMint>;
  queue?: object;
  terminal?: string;
  lookupFails?: boolean;
  uiBuilds?: readonly string[];
  noBuild?: "updating" | "missing";
  remembering?: RememberingOptions;
  healBuild?: () => void;
}>;

/** This machine's instance settings: the terminal it mints, the queue it starts with and the terminal address it is given. */
export type InstanceOptions = Readonly<{ mintTerminal?: () => Promise<TerminalMint>; queue?: object; terminal?: string }>;

/** A call the page forwarded to an instance: its path, the key it used and the host it reached. */
export type ForwardedCall = { path: string; key: string; host: string };

/** This machine's instance: the port it listens on and its state folder. */
export type LocalInstance = Readonly<{ port: number; stateDir: string }>;

/** What the forwarder of the fixture is given: whether the lookup fails, what is remembered, and the calls it records. */
export type ForwarderOptions = Readonly<{ lookupFails: boolean; remembering?: RememberingOptions; forwarded: ForwardedCall[] }>;

/** Whether the fixture's ssh runner fails every call. */
export type SshRunnerOptions = Readonly<{ fails?: boolean }>;

/** The ssh calls the runner makes: whether they fail, and what each one ran. */
export type SshRunOptions = Readonly<{ fails: boolean; ran: (readonly string[])[] }>;

/** The handler of one request to the fixture's server. */
export type FixtureRequestHandler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/** Makes the request handler for a server on `port`. */
export type FixtureHandlerFactory = (port: number) => FixtureRequestHandler;
