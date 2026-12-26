import type { ShippedDependencies, UnitsDeclaration } from "../../host-units/shipped-unit-texts-and-declarations.ts";

/** A classified-entry kind: its name, which file names it matches, how many there are, and the POSITIVE CONTROL message that says why. */
export type ClassifiedEntry = { name: string; matches: (name: string) => boolean; count: number; message: string };

/** The dependencies a fixture project's checks run with: the shipped directories plus the declared units. */
export type FixtureDependencies = ShippedDependencies & { units: UnitsDeclaration };

/** A fixture holding one entry the tool classifies nowhere, with the project's directory and the checks' dependencies. */
export type UnclassifiedFixture = { tool: string; project: string; deps: FixtureDependencies };

/** A fixture whose host check is run beside the tool's directory, with the checks' dependencies. */
export type HostCheckFixture = { root: string; tool: string; deps: FixtureDependencies };

/** A drift finding that names a unit. */
export type UnitNamed = { unit: string };

/** A drift finding that names only its problem. */
export type ProblemFinding = { problem: string };

/** An edit made to a copy of the valid host declaration before it is parsed. */
export type HostEdit = (host: Record<string, unknown>) => Record<string, unknown>;

/** A parse that may refuse, handed to `fieldRefusedBy`. */
export type ParseAttempt = () => unknown;
