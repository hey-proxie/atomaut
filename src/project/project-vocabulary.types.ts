/** A pattern a declared resource is matched by, with why it is a resource and whether it is named. */
export type ResourcePattern = { pattern: RegExp, reason: string, named: boolean };

/** The label names the project's board uses for its states. */
export type Labels = { backlog: string, needsChairman: string, outOfRelease: string, blocked: string };

/** The prefixes of the labels that name a lane, a session and an answer. */
export type Prefixes = { lane: string, session: string, answer: string };

/** The milestone names the project's roadmap uses. */
export type Milestones = { roadToVersionOne: string, outOfRelease: string };

/** The fields a row's body carries: its acceptance, its closes declaration and its fleet declaration. */
export type TemplateFields = { acceptance: string, closes: string, fleet: string };

/** The project's whole vocabulary, as {@link parseVocabulary} reads it from the declaration. */
export type Vocabulary = { labels: Labels, prefixes: Prefixes, milestones: Milestones, lanesFile: string, templateFields: TemplateFields, fleetQuestion: string, resources: ResourcePattern[] };

/** The vocabulary read once from the declaration, kept for the rest of the run. */
export type VocabularyCache = { vocabulary?: Readonly<Vocabulary> };
