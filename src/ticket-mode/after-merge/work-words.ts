// @ts-check
/** The words that say a line needs something done before it can be read. "deployed" and "installed" are left out: "after it is deployed" is normal in a line that only reads. PURE. */
const WORK_WORDS = /(?<![\w-])(?:captures?|trial|deploy|switch|switched|switching|make|create|provision|set\s+up|turn\s+on|turn\s+off|enable|disable)(?![\w-])/i;

/**
 * The first word in `texts` that suggests work, as written, or null.
 * @param texts the texts to read
 */
export const workWordIn = (...texts: readonly string[]): string | null => texts.map((text) => WORK_WORDS.exec(text)?.[0]).find((word) => word !== undefined) ?? null;
