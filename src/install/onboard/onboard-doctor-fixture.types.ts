import type { OnboardDependencies } from "../onboard.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import type { DoctorDeps as DoctorDependencies } from "../doctor/doctor-dependencies.types.ts";
import type { RepairSeams } from "../doctor/doctor-repair.types.ts";
import type { newTeam } from "../../../plugins/linear/stub.ts";

/** What the doctor reads of the fake machine: the doctor's own parts, and the seams a test replaces. */
export type MachineReading = Partial<DoctorDependencies & { seams: Partial<RepairSeams> }>;
/** The machine a test sets up at a fake home, over the doctor's parts there. */
export type MachineOf = (home: string, doctor: DoctorDependencies) => MachineReading;
/** The options of a fake tracker team: the offers' answers, the onboard parts to replace, the team, a refusal, and the machine. */
export type NewTrackerTeamOptions = { confirm?: boolean | "cancel"; over?: Partial<OnboardDependencies>; team?: ReturnType<typeof newTeam>; refuse?: string; machine?: MachineOf };
/** The doctor parts a green machine supplies, picked by their names. */
export type GreenPart<K extends keyof DoctorDependencies> = Pick<DoctorDependencies, K>;
/** The parts of the real doctor a fake home runs: the home, the stub workspace, the readings kept, and the machine. */
export type RealDoctorParts = { home: () => string; world: { fetch: typeof fetch }; rows: Check[][]; machine: MachineOf };
/** Runs the real doctor once and returns its checks. */
export type DiagnoseRun = () => Promise<Check[]>;
/** The home directory of a fake machine, read when it is needed. */
export type HomeOf = () => string;
/** The parts of a fake project machine: the home, the doctor, where the project file is, and the GraphQL answers. */
export type ProjectMachineParts = { home: string; doctor: DoctorDependencies; projectPath: () => string; graphql: (query: string) => unknown };
/** Answers a GitHub GraphQL query, with the data it returns. */
export type GraphqlOf = (query: string) => unknown;
