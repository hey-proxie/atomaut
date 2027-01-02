export type Triggers = Readonly<{ pull_request: { paths: string[]; types: string[] }; schedule: unknown; workflow_dispatch: unknown }>;
