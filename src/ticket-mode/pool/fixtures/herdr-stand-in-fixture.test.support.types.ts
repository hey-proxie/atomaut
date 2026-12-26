/** An agent or a workspace a test adds beside the runs' own. */
export type ExtraAgent = { workspace_id: string; label: string; name: string | null; session: string | null; status: string };

/** The text a herdr read returns: the pane's screen. */
export type PaneScreen = { text: string };

/** What the herdr stand-in keeps: each label's status, its screen, the calls made to it, the refusals it gives, and its extra agents. */
export type StandIn = {
  readonly status: Map<string, string>;
  readonly screen: PaneScreen;
  readonly calls: string[][];
  readonly refused: Set<string>;
  readonly reasons: Map<string, string>;
  readonly refusals: string[];
  readonly extra: ExtraAgent[];
  readonly nextWorkspace: () => number;
};
