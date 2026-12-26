/** Where a block's settings came from: the block itself, an alias, or no key at all, which is the provider's default. */
export type Source = "block" | "aliases" | "default";

/** A setting's value as the file holds it (`undefined` when no key of it is in the file), and the key the value was read from. */
export type Setting = Readonly<{ value: unknown; at: string }>;

/**
 * An old key a setting is still read from, and the place it moves to. `stale` is set when the block already holds the same value, so moving the old key
 * changes nothing: `doctor --fix` then only removes it.
 */
export type AliasRead = Readonly<{ old: string; new: string; stale: boolean }>;

/**
 * One block: its plugin's name, whether it is enabled (`enabled` absent is true), where its settings came from, and each setting by its name in the block.
 * `provider` names `none` for a publisher or reviewer with no plugin, which is never enabled in any sense that matters: see {@link isActive}.
 */
export type BlockReport = Readonly<{ provider: string; enabled: boolean; from: Source; settings: Readonly<Record<string, Setting>> }>;

/** What a key of the file holds, and where: `undefined` when the file holds none of it. */
export type Found = Readonly<{ value: unknown; at: string }>;

/** Where one setting may be named: the block's key, the old key it still stands for, and the place it moves to. */
export type Choice = Readonly<{ own: Found | undefined; alias: Found | undefined; newAt: string; same?: (left: unknown, right: unknown) => boolean }>;
