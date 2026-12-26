/** The state a fake herdr keeps across its calls: what each pane reads, what was opened, closed or refused, and what comes next. */
export type FakeHerdrState = {
  status: Map<string, string>;
  calls: string[][];
  closing: { refusal: string | null };
  reading: { refusal: string | null };
  screens: Map<string, string>;
  envs: Map<string, Record<string, string>>;
  sessionless: { on: boolean };
  opened: Map<string, string>;
  closed: Map<string, string>;
  nextWorkspace: () => number;
};
