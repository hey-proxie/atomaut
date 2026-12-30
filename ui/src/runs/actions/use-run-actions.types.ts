import type { Dispatch, SetStateAction } from "react";

import type { Client } from "../../api/client.ts";
import type { ConfigView, RunAction, ViewConnection } from "../../api/types.ts";
import type { RunEntry } from "../index.types.ts";

/** What a row's buttons do, and what they last said. */
export type RunActions = Readonly<{
  /** The keys of the runs whose request is out: their buttons wait for the answer. */
  busy: ReadonlySet<string>;
  /** The server's sentence for the last action it refused, or null. */
  refusal: string | null;
  clearRefusal: () => void;
  press: (entry: RunEntry, verb: RunAction) => void;
}>;

/** The inputs of the row actions: the client, the instance and its config, and the call that reads the queue again. */
export type ActionInputs = Readonly<{ client: Client; connection: ViewConnection | null; config: ConfigView | null; refresh: () => void }>;

/** The inputs of one press on a row's button: the action inputs, the run and the verb, and the state a press sets. */
export type PressInputs = ActionInputs & {
  entry: RunEntry;
  verb: RunAction;
  setBusy: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setRefusal: Dispatch<SetStateAction<string | null>>;
};

/** The inputs of settling the tab a press opened: the tab, whether the press was accepted, and where the terminal is read from. */
export type SettleInputs = {
  tab: Window | null;
  ok: boolean;
  client: Client;
  connection: ViewConnection | null;
  template: string | null;
  key: string;
};
