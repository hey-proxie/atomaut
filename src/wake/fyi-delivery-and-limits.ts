import { readFileSync } from "node:fs";

import { thrownFields } from "../lib/thrown.ts";
import type { SpareInstance } from "./exit-and-limits.types.ts";

export function readSpareRegistry(path: string, read: typeof readFileSync = readFileSync): Record<string, SpareInstance> {
  try {
    return JSON.parse(String(read(path, "utf8")));
  } catch (error) {
    if (thrownFields(error).code === "ENOENT") return {};
    throw error;
  }
}
