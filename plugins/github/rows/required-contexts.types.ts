/** The answers a routed `gh` gives: the rulesets read, and the classic branch read, each a text or a refusal. */
export type RoutedAnswers = { rules?: string | Error; branch?: string | Error };
