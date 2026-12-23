// @ts-check
/** The concerns, in the order the CLI and doctor list them. */
export const CONCERNS = ["tracker", "codeHost", "publisher", "reviewer", "exposure", "messaging"] as const;
export type Concern = (typeof CONCERNS)[number];

/** The blocks under `tickets.providers`, one per concern that has one. */
export const PROVIDER_BLOCKS = ["tracker", "codeHost", "publish", "reviewer", "exposure"] as const;
export type ProviderBlock = (typeof PROVIDER_BLOCKS)[number];

/** The concern a block is configured for. */
export const CONCERN_OF_BLOCK: Readonly<Record<ProviderBlock, Concern>> = { tracker: "tracker", codeHost: "codeHost", publish: "publisher", reviewer: "reviewer", exposure: "exposure" };

/**
 * The block a concern is configured in, or null for messaging, which `project.json` holds.
 *
 * @param concern the concern to find the block of
 */
export const blockOf = (concern: Concern): ProviderBlock | null => PROVIDER_BLOCKS.find((block) => CONCERN_OF_BLOCK[block] === concern) ?? null;

/** What a person calls a concern, in a sentence. */
export const CONCERN_LABEL: Readonly<Record<Concern, string>> = {
  tracker: "tracker", codeHost: "code host", publisher: "publisher", reviewer: "reviewer", exposure: "exposure", messaging: "messaging",
};

/** The concerns of which exactly one plugin must be enabled: disabling or uninstalling the only one is refused by name. */
export const REQUIRED_CONCERNS: readonly Concern[] = ["tracker", "codeHost"];
