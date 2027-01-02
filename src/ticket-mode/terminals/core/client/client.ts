/**
 * The board's client of one core (HEY-698): one lasting connection carries the calls. It speaks to the socket and never runs `hc`, whose client
 * commands start a core, as systemd services in the user's own runtime folder.
 */
import { HcRefusedError } from "./errors.ts";
import { helloOf } from "./guards.ts";
import type { Connected, Connection,HcClient, HcClientOptions, HcHello, HcLimits, Held, Line } from "./index.types.ts";
import { openLine } from "./line.ts";
import { HC_GENERATION } from "./protocol.ts";
import { assertOwnSocket } from "./socket.ts";
import { HcUnusableError } from "./unusable.ts";

const SPOKEN = `the board speaks protocol generation ${HC_GENERATION}`;

const LIMITS: HcLimits = {
  answerMs: 30_000,
  /** A send may wait 60 s for a person's draft. */
  sendMs: 75_000,
  lineBytes: 16 * 1024 * 1024,
};

/**
 * A client of the core; nothing is opened until it is asked.
 * @param options the socket, and what a test shortens
 */
export function hcClient(options: HcClientOptions): HcClient {
  const held: Held = { connected: null };
  return overConnection(held, async () => connectionOf(held, options));
}

const overConnection = (held: Held, connection: Connection): HcClient => ({
  hello: async () => {
    const { hello } = await connection();
    return hello;
  },
  call: async (method, parameters) => {
    const { line } = await connection();
    return line.call(method, parameters);
  },
  close: () => void closeHeld(held),
});

/** The connection of `held` while it is open, and otherwise a new one made with `options`. Held at once, so that calls made together share it. */
function connectionOf(held: Held, options: HcClientOptions): Promise<Connected> {
  const connected = openOrConnect({ ...held }, options);
  Object.assign(held, { connected });
  return connected;
}

async function openOrConnect(previous: Held, options: HcClientOptions): Promise<Connected> {
  const open = await openOrNull(previous);
  return open ?? connect(options);
}

/** The `connected` one of `held`, when it still is open; one that failed to open is none. */
async function openOrNull({ connected }: Held): Promise<Connected | null> {
  try {
    const open = await connected;
    return open?.line.isOpen() === true ? open : null;
  } catch {
    return null;
  }
}

async function closeHeld(held: Held): Promise<void> {
  const open = await openOrNull(held);
  open?.line.close();
}

async function connect({ socket, limits, uid = process.getuid?.() ?? -1 }: HcClientOptions): Promise<Connected> {
  assertOwnSocket(socket, uid);
  const line = await openLine(socket, { ...LIMITS, ...limits });
  return { line, hello: await greetOrClose(line, socket) };
}

async function greetOrClose(line: Line, socket: string): Promise<HcHello> {
  try {
    return await greet(line, socket);
  } catch (error) {
    line.close();
    throw error;
  }
}

/** Nothing is asked of the core at `socket` when the `line`'s greeting shows another generation. */
async function greet(line: Line, socket: string): Promise<HcHello> {
  const hello = helloOf(await askHello(line, socket));
  if (hello.generation === HC_GENERATION) return hello;
  throw new HcUnusableError(`hc at ${socket} speaks protocol generation ${hello.generation}, and ${SPOKEN}`);
}

async function askHello(line: Line, socket: string): Promise<unknown> {
  try {
    return await line.call("hello", { generation: HC_GENERATION });
  } catch (error) {
    if (!(error instanceof HcRefusedError)) throw error;
    throw new HcUnusableError(`hc at ${socket} refused the greeting (${error.kind}), and ${SPOKEN}`, { cause: error });
  }
}
