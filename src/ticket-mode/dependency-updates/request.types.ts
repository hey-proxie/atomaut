import type { WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry, Refused } from "./filed.types.ts";

/**
 * What one request is: the key it is recorded under, the repository it concerns and the text the writer is given, which is written once the team it is filed in is known (A11-267) and is given the epic that team was read
 * from. A null repository is the tool's own, for a defect of the tool: the sweep puts `tickets.toolRepository` in its place, and asks for nothing while that is unset (HEY-8).
 */
export type TicketRequest = Readonly<{ key: string; repository: string | null; request: (team: string, epic: string) => string | Promise<string> }>;

/** A request whose repository the sweep has named: the request, with the repository it concerns. */
export type RepositoryRequest = TicketRequest & { repository: string };

/** Where this sweep's requests are filed: the team of the epic `tickets.dependencyEpic`, and that epic's key. */
export type Filing = Readonly<{ team: string; epic: string }>;

/** The key a request is recorded under, and the repository it concerns. */
export type RequestKey = Readonly<{ key: string; repository: string }>;

/** What a request recorded as requested holds, to queue it or take the record back. */
export type Asked = Readonly<{ key: string; id: string; before: Entry | undefined; reask: Refused; form: WriterForm }>;

/** What a request is asked of the writer with: the function that words it, the team and epic it is filed in, and the writer's model and effort. */
export type Asking = Readonly<{ request: TicketRequest["request"]; team: string; epic: string; writer: Readonly<{ model: string; effort: string }> }>;

/** Asks the writer for one request: resolves once it is queued, or refused. */
export type AskForTicket = (request: TicketRequest) => Promise<void>;
