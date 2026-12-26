import type { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";

/** The fields a fake pull request takes beyond its number, as `fakePull` reads them. */
export type FakePullFields = Parameters<typeof fakePull>[2];

/** The branch `pushedWork` pushes, with the one commit it gets on it. */
export type PushedWorkSpec = { branch: string, file: string, text: string, message: string };

/** A `run` that answers a git call with its standard output, as the module under test takes it. */
export type GitRunner = (command: string, arguments_: string[]) => string;

/** The fields laid on each fake pull request, given its index among those seeded. */
export type FieldsByIndex = (index: number) => FakePullFields;
