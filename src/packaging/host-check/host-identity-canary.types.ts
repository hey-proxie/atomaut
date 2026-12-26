import type { parseHostConfig } from "../../host/host-config.ts";

/** A malformed host file the refusal test reads: the parsed host it was read as, and the file it came from. */
export type MalformedRefusalInput = { host: ReturnType<typeof parseHostConfig>; file: string };
