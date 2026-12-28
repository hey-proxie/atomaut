import type { Dispatch, ReactNode, SetStateAction } from "react";

import type { Client } from "../api/client.ts";
import type { Fetch } from "../api/request.types.ts";
import type { ConfigView, People, QueueView, TicketView, ViewConnection } from "../api/types.ts";
import type { Poll } from "../api/use-poll.types.ts";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import type { WriterRuns } from "../new-ticket/use-writer-runs.types.ts";
import type { UpdateView } from "../updating/update-model.types.ts";
import type { GoalEntry } from "./shell-model.types.ts";
import type { ScopeReads } from "./use-scope-reads.types.ts";

/** Everything the sidebar reads, once, so a page reuses it and never reads it again. */
export type ShellValue = Readonly<{
  /** False until the connections are known: `/api/connections` has answered, or the tab kept its last answer (A11-270). */
  connectionsReady: boolean;
  connections: readonly ViewConnection[];
  /** The reads of the instance shown: what a page calls to change something (queue a ticket, start a Grill) and to read what the shell does not. */
  client: Client;
  /** The `fetch` the client sends with: the browser's, or a test's stand-in. A read the client has no method for (the loop line's `/api/health`) sends with it too. */
  fetch: Fetch;
  /** The instance the whole UI is showing: null while the list is not read, and when it is empty (the reads then go to `/api/*` at the root). */
  connection: ViewConnection | null;
  /** Why the connections file was refused, in the service's own sentence, or null. */
  connectionsRefusal: string | null;
  switchConnection: (name: string) => void;
  retryConnections: () => void;
  /** `/api/queue`, polled every 5s: the Runs badge, the connection pill and the Runs and Run detail pages. */
  queue: LifecycleView<QueueView>;
  /** Whether the page is in the middle of an `atomaut update` (A11-217): `updating` while the queue poll fails with a reason to think so, `back` once the instance answers on the new version, else `none`. */
  update: UpdateView;
  /** The backend's sentence while the connection is an SSH remote that cannot be reached (the queue poll, which drives the pill, or the tickets read is `unreachable`), else null. A local connection's failure is never this. */
  unreachable: string | null;
  /** True once the connection has been unreachable and is reached again, until the connection is switched. */
  reconnected: boolean;
  /** "Check now": reads again at once and starts the backoff over, for the queue and for each read made once that has not answered. When the queue answers, the tickets are read again. */
  checkNow: () => void;
  /** `/api/config`, read once per connection: null until it has answered. The Tickets page reads what the instance can do from it. */
  config: ConfigView | null;
  /** `/api/tickets`, read once per connection and shown as the chosen Assignee scope: the Tickets count, the projects and the goals, and the Tickets page. */
  tickets: LifecycleView<TicketView[]>;
  /** The Assignee scope shown: the one chosen, else the setting's default. */
  scope: string;
  /** Chooses an Assignee scope, and reads its tickets when this instance reads scopes on demand and does not hold them yet. */
  chooseScope: (scope: string) => void;
  /** The scope being read now, or null. */
  readingScope: string | null;
  /** The scopes this instance has read on demand so far. */
  scopesRead: ReadonlySet<string>;
  /** Who holds the open tickets, for the Assignee counts; null until read and on an instance that lists everything at once. */
  held: People | null;
  /** Every ticket read, whatever the scope: what the Assignee counts and the label filters are made from. */
  allTickets: readonly TicketView[];
  /** The tickets and parents outside the scope that the tree nests a listed ticket under. */
  contextParents: readonly TicketView[];
  runningRuns: number | null;
  /** The chosen project's tickets, which the Tickets nav item counts; null while the tickets load. */
  ticketCount: number | null;
  /** The sidebar's Projects, each with its count: null for a project the tracker lists that has not been read yet (A11-378). */
  projects: readonly (readonly [string, number | null])[];
  project: string | null;
  chooseProject: (name: string) => void;
  goals: readonly GoalEntry[];
  goal: string;
  chooseGoal: (id: string) => void;
  /** The chosen project's tickets: the list the Tickets page (A11-196) filters by the goal. */
  projectTickets: readonly TicketView[];
  /** The new-ticket requests, polled once for every page: the Tickets page draws those under way, and the notification centre in the sidebar those finished. None on an instance that writes no tickets. */
  writers: WriterRuns;
}>;

/** The connections as the shell holds them: the list, and the refusal of the file that holds it. */
export type Listing = Readonly<{ connections: readonly ViewConnection[]; refusal: string | null }>;

/** The props of the reads of one connection: the listing, the connection and the shell's actions, with the page inside. */
export type ConnectionReadsProps = Readonly<{
  /** What a Back does to move on, for a test: the page reloads itself by default (see `useUpdate`). */
  reload?: () => void;
  listing: Listing;
  connection: ViewConnection | null;
  switchConnection: (name: string) => void;
  retryConnections: () => void;
  fetchWith: Fetch | undefined;
  children: ReactNode;
}>;

/** The props of the shell provider: the test stand-ins, and the page inside the shell. */
export type ShellProviderProps = Readonly<{ fetchWith?: Fetch; reload?: () => void; children: ReactNode }>;

/** Chooses another connection by its name. */
export type ConnectionSwitcher = (name: string) => void;

/** Sets the connection's name, as the shell remembers it. */
export type SetConnectionName = Dispatch<SetStateAction<string | null>>;

/** Sets the connections listing the shell holds. */
export type ListingSetter = Dispatch<SetStateAction<Listing | null>>;

/** Reads the connections file again. */
export type RetryRead = () => void;

/** Checks every read that has not answered now, and starts its backoff over. */
export type CheckNow = () => void;

/** Chooses an Assignee scope. */
export type ChooseScope = (next: string) => void;

/** Chooses a project by its name. */
export type ChooseProject = (name: string) => void;

/** The inputs of the connection's polls: the client, the instance and the reload a test may give. */
export type ConnectionPollsInputs = Readonly<{ client: Client; connection: ViewConnection | null; reload?: () => void }>;

/** The inputs of the shell's choices: the client, the config and the tickets read. */
export type ChoicesInputs = Readonly<{ client: Client; config: Poll<ConfigView>; ticketsRead: Poll<TicketView[]> }>;

/** The reads of the tickets and the config, which the tickets are shown with. */
export type TicketPolls = Readonly<{ ticketsRead: Poll<TicketView[]>; config: Poll<ConfigView> }>;

/** The inputs of the tickets the shell shows: the polls, the scope it reads, and whether the scope was refused. */
export type TicketsOfInputs = Readonly<{ polls: TicketPolls; reads: ScopeReads; scope: string; refusalSentence: string | null }>;

/** The inputs of the shell's picks: whether projects are on, what is read, and what is chosen. */
export type PicksInputs = Readonly<{ projectsOn: boolean; projectNames: readonly string[] | null; rememberedProject: string | null; configData: ConfigView | null; scopeChoice: string | null; refusal: ScopeReads["refusal"] }>;

/** The inputs of what the shell derives from the tickets: the tickets read, the config and the project chosen. */
export type DerivedInputs = Readonly<{ ticketsData: TicketView[] | null; ticketsReadData: TicketView[] | null; extra: readonly TicketView[]; configData: ConfigView | null; picked: string | null; projectNames: readonly string[] | null; read: ReadonlySet<string>; rememberedProject: string | null }>;

/** What the connections read gives the shell: the listing, and the function that reads it again. */
export type ListingRead = Readonly<{ listing: Listing | null; retry: RetryRead }>;
