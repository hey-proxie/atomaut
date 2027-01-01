/**
 * The icon tags of the pages the service writes itself (HEY-657). On its own, with no import, because `pages.ts` needs them and the sender of the files needs what imports `pages.ts`.
 */

/** What a page with no build of its own links in its head: no manifest, since nobody adds such a page to a home screen. */
export const SERVICE_ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">`;
