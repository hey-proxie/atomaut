/** The values a worker terminal's link carries: the workspace, pane and key of the run it opens, as `terminalLink` wrote them into the template. */
export type TerminalValues = Readonly<{ workspace?: string; pane?: string; key?: string }>;

/** The workspace and pane of a worker terminal, both named. */
export type Place = Readonly<{ workspace: string; pane: string }>;

/** The workspace and pane a run or an entry may hold, when it names them. */
export type Located = Readonly<{ workspace?: string; pane?: string }>;

/** A run as the place lookup reads it: its phase, and the workspace and pane it holds, when it names them. */
export type RunningAt = Readonly<{ phase: string; workspace?: string; pane?: string }>;

/** A run that has ended: how it ended, its id or a ticket's key, which kind of run it was, and why it failed or finished, when it says. */
export type EndedRun = Readonly<{ outcome: "failed" | "finished"; run: string; kind: "ticket" | "writer" | "publish"; reason: string | undefined }>;

/** What the board holds for a worker terminal's link: `live` while a run's agent is in it, `ended` with the run it was, or `unknown` for none. */
export type TerminalRun = Readonly<{ state: "live" | "unknown" }>
  | Readonly<{ state: "ended"; outcome: "failed" | "finished"; run: string; kind: "ticket" | "writer" | "publish"; reason?: string }>;

/** A terminal pairing code, or the reason there is none. */
export type TerminalMint = Readonly<{ code: string; note?: undefined }> | Readonly<{ code: null; note: string }>;

/** What `mintTerminalCode` reads the machine with: the home folder, the file reader, the request function and the time the call may take. */
export type MintDependencies = Readonly<{
  home: string;
  /** The text of a file in the plugin's config directory, or null when it is absent. */
  read: FileReader;
  request: typeof fetch;
  /** How long herdr web ui may take to answer before the link goes out plain. */
  timeoutMs: number;
}>;

/** Reads the text of a file at a path, or null when there is none. */
export type FileReader = (path: string) => string | null;

/** A terminal's answer that may name a pairing code. */
export type CodeAnswer = { code?: unknown };

/** A terminal's answer once it is read as JSON. */
export type ParsedAnswer = Readonly<{ body: unknown }>;

/** A test's fake terminal answer: a status and a body, or a failure, or a call that hangs. */
export type FakeTerminalAnswer = { status?: number; body?: string } | { fail: Error } | "hang";

/** A call a fake terminal received: its URL and its request init. */
export type TerminalCall = { url: string; init: RequestInit };

/** The fields a test replaces in the mint dependencies: the request, and the rest of them. */
export type DependenciesOverride = Partial<MintDependencies> & { request?: typeof fetch };

/** What a test's dependencies are built with: the plugin config files by name and text, and the fields that replace the defaults. */
export type DependenciesOptions = Readonly<{ files?: Record<string, string>; over?: DependenciesOverride }>;
