/**
 * The record of the last reboot this module made, which drives the 24 h loop guard and the read-back.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";

export type RebootRecord = { at: number, from: string, to: string, row?: number, readBackAt?: number };
export type RecordStore = { read: () => RebootRecord | null, write: (record: RebootRecord | null) => void };

/**
 * The record of the last reboot this module made, in the host's state directory. A record that exists and cannot be parsed THROWS: the loop
 * guard reading it as absent would reboot a host whose boot loader keeps choosing the old kernel, every time it is asked.
 * @param path the file that holds the record, in the state directory by default
 */
export function recordStore(path: string = stateEntryPath("kernel-reboot.json")): RecordStore {
  return {
    read() {
      const text = readRecordText(path);
      return text === null ? null : parseRecord(path, text);
    },
    write(record) {
      writeRecordFile(path, record);
    },
  };
}

function readRecordText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`${path} could not be read`, { cause });
  }
}

function parseRecord(path: string, text: string): RebootRecord {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${path} is not JSON`, { cause });
  }
}

function writeRecordFile(path: string, record: RebootRecord | null) {
  if (record === null) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record)}\n`);
}
