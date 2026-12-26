/**
 * The lint rules that need type information, run by `npm run lint:types`: what @hey-proxie/clean-code-lint's `recommended-extended-type-checked` adds to `recommended-extended`.
 * They have a config and a run of their own because ESLint's cache is keyed on a file's own text, and what such a rule reports can change when another file's types do: `npm run lint` keeps
 * its cache, and this run has none. It reads one program, `tsconfig.lint.json`, and not the project service, which took twice as long over this tree.
 * A comment that turns off one of the other run's rules is unused here, so unused comments are not reported.
 */
import tseslint from "typescript-eslint";
import cleanCode from "@hey-proxie/clean-code-lint";
import untypedRun from "./eslint.config.ts";
import type { Linter } from "eslint";

const untyped = new Set(cleanCode.configs["recommended-extended"].map(({ name }) => name));
const TYPED: Linter.Config[] = cleanCode.configs["recommended-extended-type-checked"].filter(({ name }) => !untyped.has(name)).map((entry) => ({
  ...entry,
  languageOptions: { parser: tseslint.parser as Linter.Parser, parserOptions: { projectService: false, project: ["./tsconfig.lint.json"], tsconfigRootDir: import.meta.dirname } },
  linterOptions: { reportUnusedDisableDirectives: "off" },
}));

/** The plugins of the other run with none of their rules on: ESLint reports a disable comment that names a rule it does not know. */
const KNOWN_RULES: Linter.Config = { plugins: Object.assign({}, ...(untypedRun as Linter.Config[]).map(({ plugins }) => plugins ?? {})) };

const NOT_SOURCE: Linter.Config = { ignores: ["node_modules/**", "ui/node_modules/**", "ui/dist/**", "ui/.astro/**", "vendor/**"] };

export default [NOT_SOURCE, KNOWN_RULES, ...TYPED];
