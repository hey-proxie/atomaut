/**
 * Types of `ui-build-downloads.test.ts`: the fixture a test's version folders hang off, and the options of a shipping install.
 */

/** A fixture with the tool's folder in it, where the version folders are. */
export type ToolFixture = { tool: string };

/** The options of an install a test makes: whether its release ships a UI build. */
export type ShippingOptions = { ships?: boolean };
