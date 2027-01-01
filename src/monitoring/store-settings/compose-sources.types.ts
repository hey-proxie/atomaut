/** The parts of a compose file that name a path of the host. */

export type Mount = string | { type?: string; source?: string };

export type EnvironmentFile = string | { path: string };

export type Service = { volumes?: Mount[]; env_file?: EnvironmentFile | EnvironmentFile[] };

type FromFile = Record<string, { file?: string }>;

export type Compose = { services: Record<string, Service>; secrets?: FromFile; configs?: FromFile };

export type ComposeChange = (compose: Compose) => void;
