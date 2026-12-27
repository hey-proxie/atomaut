/** The thread that checkpoints the board's database each second, on a connection of its own (HEY-490). `PASSIVE` waits for nobody, so it never makes a commit of the board wait. */
import { DatabaseSync } from "node:sqlite";
import { workerData } from "node:worker_threads";
import type { CheckpointData } from "./database.types.ts";

const EVERY_MS = 1000;

const database = new DatabaseSync((workerData as CheckpointData).path);
setInterval(() => database.exec("PRAGMA wal_checkpoint(PASSIVE)"), EVERY_MS);
