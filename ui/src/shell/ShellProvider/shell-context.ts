import { createContext } from "react";

import { createClient } from "../../api/client.ts";
import type { Fetch } from "../../api/request.types.ts";
import { NO_WRITERS } from "../../new-ticket/use-writer-runs.ts";
import { NO_UPDATE } from "../../updating/update-model.ts";
import { ALL_GOALS_ID, scopeOf } from "../shell-model.ts";
import type { ShellValue } from "../ShellProvider.types.ts";

const noop = () => undefined;

export const browserFetch: Fetch = (...arguments_) => globalThis.fetch(...arguments_);

const LOADING_VIEW = { state: "loading", data: null, refusal: null, cached: false, refresh: noop } as const;

/** The shell as it is before anything is read: nothing chosen, everything loading. */
export const LOADING_SHELL: ShellValue = {
  connectionsReady: false, client: createClient(null), fetch: browserFetch, connections: [], connection: null, connectionsRefusal: null, switchConnection: noop, retryConnections: noop,
  queue: LOADING_VIEW, update: NO_UPDATE, unreachable: null, reconnected: false, checkNow: noop, config: null, tickets: LOADING_VIEW, scope: scopeOf(null, null), chooseScope: noop, readingScope: null, scopesRead: new Set(), held: null, allTickets: [], contextParents: [],
  runningRuns: null, ticketCount: null, projects: [], project: null, chooseProject: noop, goals: [], goal: ALL_GOALS_ID, chooseGoal: noop, projectTickets: [], writers: NO_WRITERS,
};

export const ShellContext = createContext<ShellValue>(LOADING_SHELL);
