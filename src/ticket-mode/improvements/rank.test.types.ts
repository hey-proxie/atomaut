/** One ticket of the fixture: how many reviews it had, and the minutes at which a person acted on it. */
export type Fixture = Readonly<{ reviews: number; minutes: readonly number[] }>;
