import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import type { ServiceName, ServiceState } from "../../service.ts";

/** The optional texts of a registered-service check: what the service does, and its state when the caller has already read it. */
export type RegisteredCheckOptions = Readonly<{ what?: string; state?: ServiceState }>;

/** What a service's two rows are given: the state its row read, and the machine. */
export type ServiceRowsOptions = { state: ServiceState; deps: DoctorDependencies };

/** What the registration row of one service is given: its port, the unit problem and whether the port answers. */
export type RegistrationRowInput = Readonly<{ name: ServiceName; port: number; state: ServiceState; problem: string | null; answering: boolean; dependencies: DoctorDependencies }>;

/** What the answering row of one service is given: its port and whether the port answers. */
export type AnsweringRowInput = Readonly<{ name: ServiceName; port: number; state: ServiceState; answering: boolean; dependencies: DoctorDependencies }>;
