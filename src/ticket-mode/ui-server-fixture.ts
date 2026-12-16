import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/** What the tests of the routes a page reports to share. A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
export async function listen(handle: (port: number) => (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const handler = handle(port);
  const server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((done) => server.close(() => done())) };
}

/** The status and the answer's JSON of `answer`. */
export const verdictOf = async (answer: Response): Promise<readonly [number, unknown]> => [answer.status, await answer.json()];
