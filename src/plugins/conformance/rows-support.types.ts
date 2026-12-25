import type { CodeHost } from "../contracts/code-host.ts";
import type { CodeHostProbe } from "./code-host.ts";
export type Subject = Readonly<{ host: CodeHost; probe: CodeHostProbe }>;
