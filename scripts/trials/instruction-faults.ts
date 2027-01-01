/** HEY-639: `node scripts/trials/instruction-faults.ts`, which asks `check:changed` of every planted fault and takes many minutes. */
import { instructionFaultsCommand } from "./instruction-faults-program.ts";

await instructionFaultsCommand();
