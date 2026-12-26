import { delegates } from "../plugins/rows.ts";

export const { conditionalGetArgs: conditionalGetArguments, pullViewArgs: pullViewArguments } = delegates("conditionalGetArgs", "pullViewArgs");
