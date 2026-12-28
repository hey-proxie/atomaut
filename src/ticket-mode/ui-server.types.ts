import type { IncomingMessage, ServerResponse } from "node:http";

import type { activatePlugins } from "../plugins/active.ts";
import type { Exposure } from "../plugins/contracts/exposure.types.ts";
import type { Json } from "./board-routes/local-http.types.ts";
import type { startLoopMonitor } from "./instance-health/loop-delay.ts";
import type { LoopReading } from "./instance-health/loop-delay.types.ts";
import type { BrowserSessions } from "./remote-access/browser-sessions.types.ts";
import type { Connections } from "./remote-access/connections.ts";
import type { ConnectionsRead } from "./remote-access/connections.types.ts";
import type { LastKnown } from "./remote-access/last-known.types.ts";
import type { Pairing } from "./remote-access/pairing.types.ts";
import type { Forward } from "./remote-access/remote-proxy.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";

/** Every dependency the board's request handler is given. */
export type UiDependencies = Readonly<{
  port: number;
  /** This machine's board key, which a request for a pairing code carries. */
  key: string;
  sessions: BrowserSessions;
  pairing?: Pairing;
  read: ConnectionsRead;
  connections: Connections;
  forward?: Forward;
  /** The last good answer of each SSH connection, which a call that cannot reach it is answered with beside its refusal (`remote-proxy.ts`). Absent, none is kept. */
  lastKnown?: LastKnown;
  /**
   * The exposure plugin that serves the page (A11-162): the name it answers to and the `Host` and `Origin` values under it, asked only for a `Host` that is not this server's own
   * loopback, so a hostile one costs no call. Absent, or an exposure that serves nothing, the page answers on loopback only.
   */
  exposure?: Exposure;
  /** The directories the built UI is looked for in, in order, each counted when it holds `index.html`. Absent, `ui-build/` beside the running version, then the checkout's `ui/dist/` (A11-190). */
  uiBuilds?: readonly string[];
  /** What a request is answered with when no build is found: the Updating page of a release install, or the missing-build page of a checkout (A11-284). Absent, it follows what the running version is. */
  noBuild?: "updating" | "missing";
  /**
   * Fetch the running release's missing UI build, called each time the Updating page is answered (2026-10-26). Absent, a release install fetches it itself, at most once a minute, behind the update
   * lock: the board heals within a minute of a build going missing, and does not wait for the next update timer, which a sleeping Mac does not fire.
   */
  healBuild?: () => void;
  /** This service's own loop delay, which its root `/api/health` answers (A11-282). Absent, the route is not served, as on a service from before it. */
  loop?: () => LoopReading;
  /** The file the page reports of an update are kept in (HEY-22). Absent, `POST /api/page-reports` is not served, as on a service from before it. */
  pageReports?: string;
  /** The file the pages' draw times are kept in (HEY-30). Absent, `POST /api/page-draws` is not served, as on a service from before it. */
  pageDraws?: string;
}>;

/** What the board starts with: its settings, its loop monitor, its plugins, and its log. */
export type BoardStart = Readonly<{ settings: TicketSettings; loop: ReturnType<typeof startLoopMonitor>; active: Awaited<ReturnType<typeof activatePlugins>>; log: BoardLog }>;

/** A line of the board's log. */
export type BoardLog = (line: string) => void;

/** A request that failed: the log it is written to, the request and its response, and the error. */
export type FailedRequest = Readonly<{ log: BoardLog; request: IncomingMessage; response: ServerResponse; err: unknown }>;

/** A port a probe server listened on, as the address it names it by. */
export type ListeningPort = { port: number };

/** The answer of `/api/pair-code`: the one-time code a browser is paired with. */
export type PairCodeAnswer = { code: string };

/** The body of a pairing request, read as JSON. */
export type PairBody = Readonly<{ body: Json }>;

/** A served board that can be closed. */
export type Closable = { close: () => Promise<void> };
