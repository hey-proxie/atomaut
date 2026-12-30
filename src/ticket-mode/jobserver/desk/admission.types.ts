import type { DeskSeams } from "../desk.types.ts";
import type { Parking } from "../waiting/parking.ts";
import type { LeaseBook } from "./lease-book.ts";
import type { Queue } from "./queue.ts";

/** What leases are given with: what the desk reads, the leases, those who wait, and the leases that are parked. */
export type AdmissionParts = Readonly<{ seams: DeskSeams; book: LeaseBook; queue: Queue; parking: Parking }>;
