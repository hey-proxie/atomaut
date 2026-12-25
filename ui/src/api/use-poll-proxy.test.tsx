/** usePoll against the proxy's real answers: unreachable, reconnecting and the last known data. */
import { renderHook } from "@testing-library/react";
import { type Connection, type Connections } from "../../../src/ticket-mode/remote-access/connections.ts";
import { Unreachable } from "../../../src/ticket-mode/remote-access/remote.ts";
import { proxy } from "../../../src/ticket-mode/remote-access/remote-proxy.ts";
import type { Forward } from "../../../src/ticket-mode/remote-access/remote-proxy.types.ts";
import { createClient } from "./client.ts";
import { usePoll } from "./use-poll.ts";
import { type ViewConnection } from "./types.ts";
import { ok, advance, seen, setVisibility, scriptedPoll, polling, scripted, answerWith, restart } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

/** The proxy's own answers, served through a `fetch`: what `ticket:ui` sends a page for a call to connection `name`. */
const PERSONAL: Connection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };
const TARGET = { key: "k".repeat(48), host: "127.0.0.1:4747", address: { socket: "/tmp/none.sock" }, terminal: () => null };

import type { Break } from "./use-poll-proxy.types.ts";

function fetchThroughProxy(broken: Break, kind: Connection["kind"]) {
  const connection = { ...PERSONAL, kind } as Connection;
  const connections = {
    get: (name: string) => (name === connection.name ? connection : undefined),
    reach: async () => { if (broken === "reach") throw new Unreachable("ssh: connection timed out"); return TARGET; },
    restart: async () => TARGET,
    answered: () => undefined,
    forget: () => undefined,
    close: () => undefined,
  } as unknown as Connections;
  const forward: Forward = async () => {
    if (broken === "forward") throw new Error("connect ECONNREFUSED");
    if (broken === "key") return { status: 401, body: "{}" };
    return { status: 200, body: "<html>not json</html>" };
  };
  return (async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url, "http://page");
    const parts = pathname.split("/");
    const name = parts[2];
    const rest = parts.slice(3);
    const [status, value] = await proxy(connections, name, { request: { method: init.method ?? "GET", path: `/${rest.join("/")}${search}`, body: null }, forward });
    return Response.json(value, { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
}

describe("usePoll unreachable versus reconnecting versus error, with the proxy's real answers", () => {
  const CANNOT_REACH: readonly Break[] = ["reach", "forward", "key"];

  for (const broken of CANNOT_REACH) {
    it(`is unreachable for an SSH connection when the proxy cannot reach it (${broken}), and keeps the data it last had`, async () => {
      const personal: ViewConnection = { name: "personal", kind: "ssh" };
      let isGood = true;
      const working = createClient(personal, { fetch: (async () => Response.json([{ key: "A11-1" }])) as unknown as typeof globalThis.fetch });
      const broke = createClient(personal, { fetch: fetchThroughProxy(broken, "ssh") });
      const { result } = renderHook(() => usePoll((signal) => (isGood ? working.tickets(signal) : broke.tickets(signal)), { connection: personal }));
      await advance(0);
      expect(result.current.state).toBe("ready");
      isGood = false;
      await advance(5_000);
      expect(result.current.state).toBe("unreachable");
      expect(result.current.data).toEqual([{ key: "A11-1" }]);
      expect(result.current.refusal).toMatch(/^cannot reach /);
    });

    for (const kind of ["local", "https"] as const) {
      it(`is reconnecting for a ${kind} connection that fails the same way (${broken}): its instance is restarting, not an error it answered with`, async () => {
        const connection: ViewConnection = { name: "personal", kind };
        const client = createClient(connection, { fetch: fetchThroughProxy(broken, kind) });
        const { result } = renderHook(() => usePoll(client.tickets, { connection }));
        await advance(0);
        expect(result.current.state).toBe("reconnecting");
        expect(result.current.refusal).toMatch(/^cannot reach /);
      });
    }
  }

  it("is reconnecting for an SSH connection whose instance was reached but answered something that is not JSON with a 502, which is not the proxy's 'cannot reach'", async () => {
    const connection: ViewConnection = { name: "personal", kind: "ssh" };
    const client = createClient(connection, { fetch: fetchThroughProxy("not-json", "ssh") });
    const { result } = await polling(client.tickets, { connection });
    expect(result.current.state).toBe("reconnecting");
    expect(result.current.refusal).toBe("personal's instance answered with something that is not JSON");
  });

  it("is reconnecting for an SSH connection when ticket:ui itself cannot be fetched", async () => {
    const connection: ViewConnection = { name: "personal", kind: "ssh" };
    const client = createClient(connection, { fetch: (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof globalThis.fetch });
    const { result } = await polling(client.tickets, { connection });
    expect(result.current).toMatchObject({ state: "reconnecting", refusal: "Failed to fetch" });
  });

  it("is reconnecting for a null connection, which addresses the local instance", async () => {
    const client = createClient(null, { fetch: (async () => Response.json({ error: "cannot reach the instance: down" }, { status: 502 })) as unknown as typeof globalThis.fetch });
    const { result } = await polling(client.tickets, { connection: null });
    expect(result.current.state).toBe("reconnecting");
  });
});

describe("usePoll with the proxy's last known data (A11-195)", () => {
  it("shows the proxy's last known data at once when the first read already finds the connection unreachable, and the data it holds once it has some", async () => {
    const personal: ViewConnection = { name: "personal", kind: "ssh" };
    const gone = (kept: unknown) => (async () => Response.json({ error: "cannot reach personal over SSH: timed out", ...(kept === undefined ? {} : { lastKnown: kept }) }, { status: 502 })) as unknown as typeof globalThis.fetch;
    const fresh = renderHook(() => usePoll(createClient(personal, { fetch: gone({ value: [{ key: "A11-1" }], readAt: "2026-10-24T10:00:00.000Z" }) }).tickets, { connection: personal }));
    await advance(0);
    expect(fresh.result.current).toMatchObject({ state: "unreachable", data: [{ key: "A11-1" }], refusal: "cannot reach personal over SSH: timed out" });
    const none = renderHook(() => usePoll(createClient(personal, { fetch: gone(undefined) }).tickets, { connection: personal }));
    await advance(0);
    expect(none.result.current).toMatchObject({ state: "unreachable", data: null });
    let isGood = true;
    const live = createClient(personal, { fetch: (async () => Response.json([{ key: "A11-2" }])) as unknown as typeof globalThis.fetch });
    const down = createClient(personal, { fetch: gone({ value: [{ key: "A11-1" }], readAt: "2026-10-24T10:00:00.000Z" }) });
    const holding = renderHook(() => usePoll((signal) => (isGood ? live.tickets(signal) : down.tickets(signal)), { connection: personal }));
    await advance(0);
    isGood = false;
    await advance(5_000);
    expect(holding.result.current).toMatchObject({ state: "unreachable", data: [{ key: "A11-2" }] });
  });

  it("ignores a last known on a failure that is not the proxy's 'cannot reach'", async () => {
    const personal: ViewConnection = { name: "personal", kind: "ssh" };
    const client = createClient(personal, { fetch: (async () => Response.json({ error: "tracker refused", lastKnown: { value: [{ key: "A11-1" }], readAt: "2026-10-24T10:00:00.000Z" } }, { status: 500 })) as unknown as typeof globalThis.fetch });
    const { result } = renderHook(() => usePoll(client.tickets, { connection: personal }));
    await advance(0);
    expect(result.current).toMatchObject({ state: "error", data: null });
  });
});

describe("usePoll reconnecting (A11-211)", () => {
  it("is reconnecting for no answer, a proxy's 502 and a 503, keeps the last data, and backs off 2s then 4s", async () => {
    const { result, calls, start } = await scriptedPoll<number[]>([ok([1]), restart(), answerWith(502, "<html>Bad Gateway</html>"), answerWith(503, "starting"), ok([2])]);
    expect(result.current.state).toBe("ready");
    for (const [wait, refusal] of [[5_000, "Failed to fetch"], [2_000, "<html>Bad Gateway</html>"], [4_000, "starting"]] as const) {
      await advance(wait);
      expect(result.current).toMatchObject({ state: "reconnecting", data: [1], refusal });
    }
    expect(seen(calls, start)).toEqual([0, 5_000, 7_000, 11_000]);
    await advance(8_000);
    expect(result.current).toMatchObject({ state: "ready", data: [2], refusal: null });
  });

  it("is an error, with the server's sentence, for an answer that is not a restart", async () => {
    const { read } = scripted<number[]>([ok([1]), answerWith(500, "Linear refused the key")]);
    const { result } = await polling(read);
    await advance(5_000);
    expect(result.current).toMatchObject({ state: "error", data: [1], refusal: "Linear refused the key" });
    for (const status of [400, 403, 404, 504]) {
      const { result: seenStatus } = await polling(scripted<number[]>([answerWith(status, "no")]).read);
      expect(seenStatus.current.state, String(status)).toBe("error");
    }
  });

  it("is still unreachable for an SSH 502 'cannot reach', which is its own state", async () => {
    const { read } = scripted<number[]>([{ ok: false, status: 502, refusal: "cannot reach personal over SSH: down", unreachable: true }]);
    const { result } = await polling(read, { connection: { name: "personal", kind: "ssh" } });
    expect(result.current.state).toBe("unreachable");
  });
});
