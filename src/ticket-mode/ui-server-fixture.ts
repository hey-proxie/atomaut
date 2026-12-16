import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** What the tests of the routes a page reports to share. A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
export async function listen(handle: (port: number) => (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const handler = handle(port);
  server.on("request", (req, res) => { void handler(req, res); });
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((done) => server.close(() => done())) };
}

/** The status and the answer's JSON of `answer`. */
export const verdictOf = async (answer: Response): Promise<readonly [number, unknown]> => [answer.status, await answer.json()];
