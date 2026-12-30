import type { Fetch } from "./github-api.types.ts";
import type { AppIdentity } from "./jwt.types.ts";

/** What an App's installation grants (A11-172): the permissions it holds by name (`statuses: "write"`), the App's slug, and the page where its owner changes and accepts them. */
export type InstallationGrant = { permissions: Record<string, string>, appSlug: string | null, htmlUrl: string | null };

/** An App with what signs a request as it: its private key, the `fetch` that sends it and the time (epoch seconds) the signature is made at. */
export type AsTheApp = { app: AppIdentity, privateKey: string, fetch: Fetch, now: number, apiBase?: string };

/** The options of {@link ownerInstallation}: the organisation the App is looked for on. */
export type OwnerQuery = { owner: string };

/** The fields of an installation's reply that the owner question reads. */
export type OwnerReply = { id?: unknown, permissions?: unknown };

/** The options of {@link repositoriesWithoutInstallation}: the repositories asked about, each `owner/name`. */
export type ReposQuery = { repos: readonly string[] };

/** The field of an installation's reply that says it is suspended. */
export type SuspensionReply = { suspended_at?: unknown };

/** The options of {@link slugOfApp}: the JWT and the API's base URL. */
export type SlugOptions = { jwt: string, apiBase: string };

/** The field of GitHub's answer to `GET /app` that holds the App's slug. */
export type SlugReply = { slug?: unknown };

/** The options of {@link readIfThere}: the URL to read and the JWT. */
export type ReadIfThereOptions = { url: string, jwt: string };

/** The fields of an installation's reply that its permissions are read from. */
export type InstallationReply = { permissions?: unknown, app_slug?: unknown, html_url?: unknown };

/** The App's installation on one organisation, its id and the permissions it grants, or null when the App is not installed there; and the App's slug either way. */
export type OwnerInstallation = { appSlug: string, installation: { id: string, permissions: Record<string, string> } | null };

/** The repositories, of those asked about, that the App is not installed on or is suspended on; and the App's slug. */
export type RepositoryInstallations = { appSlug: string, missing: string[] };
