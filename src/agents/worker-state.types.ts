/** The result of parsing a declaration that was accepted: the declaration itself. */
export type ParsedDeclaration = { declaration: object };

/** The result of parsing a declaration that was refused: the refusal's name. */
export type RefusedParse = { refused: { refused: string } };

/** The result of parsing a declaration that was refused: the refusal's words. */
export type RefusedWhy = { refused: { why: string } };
