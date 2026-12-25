/** Test support: what `ticket-host-delivery.test.ts` and its end-to-end file both use. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { createFakeProvider } from "./providers/fake-provider.ts";
import { main as reply } from "./replies/reply-cli.ts";

export const SESSION = "board-x";

export const scratch = mkdtempSync(join(tmpdir(), "ticket-host-delivery-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
export let made = 0;

/** A ticket-only host on disk: its folder, its host file and the `HOME` of the processes that run on it. */
export type TicketHost = { dir: string; hostPath: string; home: string };

/** A ticket-only host file in a new directory: `tickets.herdrSession` is {@link SESSION}, and `tickets.messaging` is `messaging` when it is given. */
export function ticketHost(messaging?: unknown): TicketHost {
  const dir = freshDirectory();
  const home = join(dir, "home");
  mkdirSync(home);
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: {}, tickets: { port: 4899, herdrSession: SESSION, ...(messaging === undefined ? {} : { messaging }) } }));
  return { dir, hostPath, home };
}

/** A new directory in the scratch directory. */
export function freshDirectory(): string {
  const dir = join(scratch, `case-${made++}`);
  mkdirSync(dir);
  return dir;
}

export const VOICE = { provider: "voice", liveDelivery: ["liaison"] };

/** `chairman:reply` run with `argv` under `host`'s environment, with the voice provider replaced by `provider`. */
export async function replyOn(host: TicketHost, argv: string[], provider = createFakeProvider({ id: "voice", capabilities: { spoken: true } })) {
  const [out, err]: string[][] = [[], []];
  const code = await reply(argv, {
    root: freshDirectory(), home: host.home, env: { ATOMAUT_HOST: host.hostPath, GH_CONFIG_DIR: join(host.home, "gh") }, providers: { voice: () => provider },
    out: (line) => out.push(line), err: (line) => err.push(line),
  });
  return { code, out: out.join("\n"), err: err.join("\n"), provider };
}
