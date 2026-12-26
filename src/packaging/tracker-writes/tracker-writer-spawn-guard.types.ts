/** A `gh` spawn helper under test: it takes the argv of a call and either runs it or refuses it. */
export type SpawnHelper = (arguments_: string[]) => unknown;
