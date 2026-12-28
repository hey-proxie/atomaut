/**
 * The thread that checkpoints the board's database, on a connection of its own (HEY-490). `PASSIVE` waits for nobody, so it never makes a commit of the board wait. It looks each second and checkpoints only once the log is long (HEY-512): after
 * a checkpoint that copied the whole log, the next commit starts it again from the beginning, and forces its new header to the disk inside `COMMIT`, on the board's thread. `NOOP` copies nothing and answers the log's length.
 */
import { DatabaseSync } from "node:sqlite";
import { workerData } from "node:worker_threads";

import type { CheckpointData, CheckpointRow } from "./database.types.ts";

const EVERY_MS = 1000;

const { path, limit } = workerData as CheckpointData;
const database = new DatabaseSync(path);
const length = database.prepare("PRAGMA wal_checkpoint(NOOP)");
setInterval(() => {
  if ((length.get() as CheckpointRow).log >= limit) database.exec("PRAGMA wal_checkpoint(PASSIVE)");
}, EVERY_MS);
