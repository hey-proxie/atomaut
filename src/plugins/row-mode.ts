// @ts-check
import { readFileSync } from "node:fs";

import { hostConfigPath } from "../host/host-config.ts";
import { registerHostFileReader, registerRowsProjectHelpers } from "./code-host-slot.ts";
import { rowsProjectHelpers } from "./rows-helpers.ts";

registerRowsProjectHelpers(rowsProjectHelpers);
registerHostFileReader((environment) => {
  try {
    return readFileSync(hostConfigPath({ env: environment }), "utf8");
  } catch {
    return null;
  }
});

export { delegate, delegates, rows } from "./rows.ts";
