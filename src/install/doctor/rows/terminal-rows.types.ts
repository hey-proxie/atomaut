import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";

/** What the answering row of the terminal is given: whether its health route answers, the port asked, the service state and the machine. */
export type TerminalAnsweringInput = Readonly<{ answering: boolean; port: number; state: ReturnType<DoctorDependencies["serviceState"]>; dependencies: DoctorDependencies }>;
