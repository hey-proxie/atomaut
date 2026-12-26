/** The fixtures of a fake row: its labels, its state and body, its Status on the board, and whether its board or its Status move is unreadable or fails. */
export type FakeRowOptions = {
  labels?: string[];
  state?: "OPEN" | "CLOSED";
  body?: string;
  status?: string | null;
  unreadableBoard?: boolean;
  statusMoveFails?: boolean;
};

/** What a captured call returned, with the text it printed to stdout and stderr. */
export type Captured<T> = { code: T; out: string; err: string };

/** The text a redirected stdout and stderr wrote, with the function that puts the real streams back. */
export type RedirectedStreams = { output: { out: string; err: string }; restore: () => void };

/** The fixtures of the fake GitHub: where an item added to a project lands, by owner and board number. */
export type FakeGitHubOptions = { itemAddLandsOn?: { owner: string; number: number } };

/** A project board as the fake GitHub records it: the repository of its row and the Status it holds. */
export type BoardSnapshot = { repo: string; status: string | null };

/** An edit of a row's labels, with the repository the edit went to. */
export type LabelEdit = { repo: string; labels: string[] };

/** An item added to a project board, by its number and the owner of the board. */
export type ItemAdd = { number: number; owner: string };

/** A repository a call may name, when it names one. */
export type RepositoryScope = { repo?: string };

/** A repository, named. */
export type RepositoryOnly = { repo: string };
