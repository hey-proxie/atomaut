// @ts-check
import type { IncomingMessage, Server, ServerResponse } from "node:http";

import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import type { RereadEvery } from "./host-clones/host-clones.types.ts";
import type { RequestHealthDependencies } from "./instance-health/health-route.types.ts";
import type { LoopRecorder } from "./instance-health/loop-minutes.types.ts";
import type { PluginsApi } from "./plugin-settings/plugins-api.ts";
import type { Api, ReadBoard } from "./read-routes.types.ts";
import type { BoardSnapshot, SnapshotPost, ToBoard, ToRequests } from "./thread-messages.types.ts";

/** The board thread as this thread reaches it: `parentPort`, or a test's stand-in. */
export type BoardPort = Readonly<{ postMessage: (message: ToBoard) => void; on: (event: "message", listener: (message: ToRequests) => void) => unknown }>;

/** Whether a command is a program on the path it was read from. */
export type CommandOnPath = (command: string) => boolean;

/** The route table of this thread in two parts: its own routes, which answer `undefined` for a request that is not theirs, and the board thread's, which every other request is forwarded to. */
export type Routes = Readonly<{ local: (...call: Parameters<Api>) => Promise<[number, unknown] | undefined>; forward: Api }>;

/** How a request is sent to the board thread: its method, path and body, and the answer comes back to the caller. */
export type Sender = (...call: Parameters<Api>) => Promise<[number, unknown]>;

/** A page read under way: the name it is timed under, and which of the recorder's two counts it goes in. */
export type PageRead = Readonly<{ name: string; by: "read" | "forwarded" }>;

/** What `answerTimed` is given: the instance's port and key, its route table and the loop recorder the page reads go to. */
export type AnswerTimedOptions = Readonly<{ port: number; key: string; routes: Routes; recorder: LoopRecorder }>;

/** The latest board snapshot this thread holds, read where it is needed. */
export type LatestSnapshot = () => { snapshot: BoardSnapshot };

/** What `listenAndAnnounce` is given: the server, the board thread's port, the port number and what is told once it listens. */
export type ListenAnnounceOptions = Readonly<{ server: Server; boardPort: BoardPort; portNumber: number; listening: () => void }>;

/** Is told of a page read, as this thread answers it or as it forwards it. */
export type PageReadNoter = (read: PageRead) => void;

/** Is told each snapshot the board thread posts. */
export type SnapshotHandler = (snapshot: SnapshotPost) => void;

/** The answer to one call the board thread was sent. */
export type AnswerHandler = (answer: [number, unknown]) => void;

/** What the reads' board is built from: the tracker, the plugins, the latest snapshot, the health and the terminal read. */
export type ReadBoardParts = Readonly<{ source: TicketSource; plugins: ReadBoard["plugins"]; latest: () => BoardSnapshot; health: () => unknown; terminalRead: () => void }>;

/** The parts the latest reads come from: the tracker, the latest snapshot and the terminal read. */
export type LatestReadParts = Readonly<{ source: TicketSource; latest: () => BoardSnapshot; terminalRead: () => void }>;

/** The parts the terminal address is read through: the latest snapshot and the terminal read. */
export type TerminalAddressParts = Readonly<{ latest: () => BoardSnapshot; terminalRead: () => void }>;

/** The terminal address as the board thread last read it, asked for again first. */
export type TerminalAddressRead = () => Promise<BoardSnapshot["terminal"]>;

/** Answers one request, with the response it is answered on. */
export type RequestListener = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/** What a test may drive in place of a real interval and of the plugins' checks. */
export type ServeSeams = Pick<RequestHealthDependencies, "every"> & Readonly<{ plugins?: ServedPlugins; tracker?: ReadBoard["source"]; rereadEvery?: RereadEvery }>;

/** The Plugins section as this thread serves it: its reads, and the check of a secret the board thread stored. */
export type ServedPlugins = Pick<PluginsApi, "read" | "secretChecks">;

/** What the thread's routes are made over: its reads' board, its plugins and the board thread's port. */
export type RouteParts = Readonly<{ board: ReadBoard; plugins: ServedPlugins; port: BoardPort }>;
