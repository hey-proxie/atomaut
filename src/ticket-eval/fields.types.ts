/**
 * Types of `fields.ts`: what one field of a read file must be.
 */

/** A field's test, and how a refusal tells what it wants. */
export type Field = Readonly<{ isValid: (value: unknown) => boolean; wants: string }>;
