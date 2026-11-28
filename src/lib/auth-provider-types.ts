/**
 * Shared admin-auth-settings types. Kept free of Node-only imports so both the
 * server settings module and the admin client UI can use the same shapes.
 */

export type AuthProviderId = "google" | "discord";

export type AdminAuthProviderView = {
  provider: AuthProviderId;
  /** Resolved effective state: login with this provider is available. */
  enabled: boolean;
  /** Admin has stored a settings row for this provider in the database. */
  stored: boolean;
  configured: boolean;
  maskedClientId: string | null;
  secretSet: boolean;
  source: "database" | "environment" | null;
  /** Callback URL to register in the Google Cloud / Discord developer console. */
  redirectUri: string;
  updatedAt: number | null;
  updatedBy: string | null;
  updatedByName: string | null;
};

export type AuthProviderSettingsResponse = {
  providers: Record<AuthProviderId, AdminAuthProviderView>;
  /** Snapshot stamp for optimistic-concurrency saves. */
  updatedAt: number;
};
