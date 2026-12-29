import type { Server } from "node:http";
import type { ListenOptions } from "node:net";

/** One line of the queue: a stored delivery's identity, its event, and the fields the gate reads from its payload. */
export type QueueLine = { deliveryId: string; event: string; action: string | null; repo: string | null; number: number | null; sha: string | null; receivedAt: string; };

/** The pull request or commit a delivery concerns: its number and its head commit, each when the payload names one. */
export type Subject = { number: number | null; sha: string | null; };

/** The ids of deliveries already stored, so that a redelivery is answered and not stored again. */
export type Seen = { has(id: string): boolean; add(id: string): void; };

/** What the receiver answers a delivery with: a status, a JSON body, and the line to log, when there is one. */
export type Reply = { status: number; body: Record<string, unknown>; log: string | null; };

/** A delivery as it arrives: its headers, and its body exactly as sent, for the signature. */
export type Delivery = { headers: Record<string, string | string[] | undefined>; rawBody: Buffer | string; };

/** The receiver's dependencies: the secret, the seen ids, where a line is appended, and the clock. */
export type Ports = { secret: string; seen: Seen; append: (line: QueueLine) => void; now: () => Date; };

/** A verdict on one delivery: the reply to send, or the stored delivery's identity and event. */
export type Verdict = { reply: Reply } | { deliveryId: string; event: string; };

/** The options of {@link serve}: the port, the secret and queue files, and the optional log, clock and heartbeat timer. */
export type ServeOptions = {
  port: number; secretFile: string; queue: string;
  log?: (line: string) => void; now?: () => Date;
  /** The heartbeat's timer, injectable so a test needs no 30 seconds. Returns what stops it. */
  every?: (run: () => void, ms: number) => () => void;
  /** The environment a socket is handed in (`LISTEN_PID`, `LISTEN_FDS`), and the pid it has to name. */
  env?: NodeJS.ProcessEnv; pid?: number;
};

/** The flags the receiver takes from its command line. */
export type ReceiverArguments = { port: number; secretFile: string; queue: string; };

/** Stops the receiver accepting, and resolves once the last request it accepted is answered. */
export type Drain = () => Promise<void>;

/** A started receiver: the server, the port it listens on, the way to stop it, and the way to stop it once what it accepted is answered. */
export type ReceiverHandle = { server: Server; port: number; stop: () => Promise<void>; drain: Drain; };

/** Where a server listens: a port and host, or the descriptor of a socket the process was handed. */
export type ListenTarget = ListenOptions | { fd: number; };

/** One step of the heartbeat, run on every beat. */
export type HeartbeatStep = () => void;

/** Stops the heartbeat. */
export type StopHeartbeat = () => void;

/** Writes one line of log output. */
export type LogLine = (line: string) => void;

/** The delivery as the store reads it: its raw body, its id, and its event. */
export type StoredDeliveryInput = { rawBody: Buffer | string; deliveryId: string; event: string; };

/** The file of seen ids, and the id to add to it, with the lines it has and the most it may keep. */
export type IdLogInput = { path: string; ids: Set<string>; id: string; lines: number; limit: number; };

/** What a test's post got back: the status, and the text of the body. */
export type PostReply = { status: number; text: string; };

/** The files and headers one serve test sends to: the secret, the queue, the log lines it collects, and the request headers. */
export type ServeAnswerCase = { secretFile: string; queue: string; logs: string[]; headers: Record<string, string>; };

/** The running receiver and what a refusal test needs: its queue, its log lines, and the headers it sends. */
export type RefusalCase = { started: ReceiverHandle; queue: string; logs: string[]; headers: Record<string, string>; };

/** The files a heartbeat test reads: the secret, the queue, and the heartbeat file. */
export type HeartbeatFiles = { secretFile: string; queue: string; alive: string; };

/** A refused start: the directory it was made in, and the heartbeat files it must not write. */
export type RefusedStartCase = HeartbeatFiles & { directory: string; };

/** Moves the test's clock. */
export type SetClock = (next: Date) => void;

/** The part of a check suite, check run or workflow run that is read. */
export type CheckObject = { head_sha?: unknown; pull_requests?: ({ number?: unknown } | null)[] };

/** A webhook's decoded body, as far as its subject is read from it. */
export type WebhookPayload = {
  number?: unknown;
  pull_request?: { number?: unknown; head?: { sha?: unknown } };
  issue?: { number?: unknown };
  merge_group?: { head_sha?: unknown };
  check_suite?: CheckObject;
  check_run?: CheckObject;
  workflow_run?: CheckObject;
};
