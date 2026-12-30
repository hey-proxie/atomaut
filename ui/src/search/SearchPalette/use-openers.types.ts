import type { Page } from "../../shell/routes.types.ts";
import type { ShellValue } from "../../shell/ShellProvider.types.ts";
import type { browserStorage } from "../../shell/storage.ts";
import type { PaletteAction } from "../SearchPalette.types.ts";

/** What opening a ticket needs: the storage, the shell, the page, closing, and how a refusal is shown. */
export type OpenDependencies = { storage: ReturnType<typeof browserStorage>; shell: ShellValue; page: Page; onClose: PaletteAction; refuse: (message: string) => void };
