/** Whether a body line is a field's header: not matched, or matched with the command it carries inline, if any. */
export type HeaderMatch = { matched: false; } | { matched: true; inline: string | null; };

/** The two spellings of a field header: the markdown heading, and the bold or plain `Field:` form. */
export type SectionHeaderPatterns = { heading: RegExp; plain: RegExp; };
