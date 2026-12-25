import type { AppIdentity, homeHostConfig } from "../../host/host-config.ts";

/** The reviewer's app as the host declares it: `app` is `null` when the reviewer takes a user account (nothing is minted, as before); `unknown` is the reason the declaration could not be read. */
export type ReviewerApp = { app: AppIdentity | null; } | { unknown: string; };

/** Reads the host's declaration, which throws when it cannot be read. */
export type HostDeclarationRead = () => ReturnType<typeof homeHostConfig>;

/** The host's declaration as read, or the reason it could not be read. */
export type DeclarationOutcome = { declared: ReturnType<typeof homeHostConfig>; } | { unknown: string; };
