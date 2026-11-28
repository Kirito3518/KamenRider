/**
 * Runtime-administrable Google/Discord OAuth settings.
 *
 * Admin changes are stored in the auth SQLite database (`auth_provider_settings`)
 * and take effect immediately: `getAuth()` rebuilds the better-auth instance
 * whenever the resolved provider configuration changes, so no server restart
 * or environment-variable edit is required.
 *
 * Resolution order per provider:
 *   - No row stored yet         → fall back to GOOGLE_* and DISCORD_* env vars (legacy).
 *   - Row stored, enabled = 0   → provider disabled, env vars ignored (admin override).
 *   - Row stored, enabled = 1   → the stored Client ID/Secret are used.
 *
 * Secrets are stored encrypted (AES-256-GCM, same key machinery as top-up
 * provider keys) and are never included in any admin-facing response.
 */

import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/topup/secrets";
import type {
  AdminAuthProviderView,
  AuthProviderId,
  AuthProviderSettingsResponse,
} from "@/lib/auth-provider-types";

export type {
  AdminAuthProviderView,
  AuthProviderId,
  AuthProviderSettingsResponse,
} from "@/lib/auth-provider-types";

export const AUTH_PROVIDERS = ["google", "discord"] as const;

export type AuthProviderRow = {
  provider: AuthProviderId;
  enabled: number;
  client_id: string | null;
  client_secret_enc: string | null;
  updated_at: number | null;
  updated_by: string | null;
};

export type ResolvedAuthProvider = {
  clientId: string;
  clientSecret: string;
  /** Where the credentials came from: "database" or "environment". */
  source: "database" | "environment";
};

export class AuthProviderSettingsError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthProviderSettingsError";
    this.status = status;
    this.code = code;
  }
}

export type AuthSettingsActor = { id: string; name: string };

function nowMs() {
  return Date.now();
}

export function isAuthProvider(value: unknown): value is AuthProviderId {
  return typeof value === "string" && (AUTH_PROVIDERS as readonly string[]).includes(value);
}

const schemaEnsured = new WeakSet<Database.Database>();

export function ensureAuthProviderSettingsSchema(database: Database.Database) {
  if (schemaEnsured.has(database)) return;
  database.exec(
    `CREATE TABLE IF NOT EXISTS auth_provider_settings (
       provider TEXT PRIMARY KEY CHECK(provider IN ('google','discord')),
       enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
       client_id TEXT,
       client_secret_enc TEXT,
       updated_at INTEGER,
       updated_by TEXT
     )`,
  );
  schemaEnsured.add(database);
}

function readRow(
  database: Database.Database,
  provider: AuthProviderId,
): AuthProviderRow | null {
  ensureAuthProviderSettingsSchema(database);
  const row = database
    .prepare("SELECT * FROM auth_provider_settings WHERE provider = ?")
    .get(provider) as AuthProviderRow | undefined;
  return row ?? null;
}

function readAllRows(database: Database.Database): AuthProviderRow[] {
  ensureAuthProviderSettingsSchema(database);
  return database
    .prepare("SELECT * FROM auth_provider_settings ORDER BY provider")
    .all() as AuthProviderRow[];
}

function envCredentials(provider: AuthProviderId): { clientId: string; clientSecret: string } | null {
  const prefix = provider === "google" ? "GOOGLE" : "DISCORD";
  const clientId = process.env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`]?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function storedCredentials(row: AuthProviderRow | null): { clientId: string; clientSecret: string } | null {
  if (!row || row.enabled !== 1) return null;
  const clientId = row.client_id?.trim();
  const clientSecret = decryptSecret(row.client_secret_enc);
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/**
 * Effective provider config for the better-auth options. A stored row always
 * wins: enabled → stored credentials, disabled → provider turned off. With no
 * stored row the legacy env vars still work.
 */
export function resolveAuthProvider(
  database: Database.Database,
  provider: AuthProviderId,
): ResolvedAuthProvider | null {
  const row = readRow(database, provider);
  if (row) {
    const stored = storedCredentials(row);
    if (!stored) return null;
    return { ...stored, source: "database" };
  }
  const env = envCredentials(provider);
  if (!env) return null;
  return { ...env, source: "environment" };
}

/** The socialProviders object better-auth expects (only enabled providers). */
export function resolveSocialProviders(
  database: Database.Database,
): Partial<Record<AuthProviderId, { clientId: string; clientSecret: string }>> {
  const providers: Partial<Record<AuthProviderId, { clientId: string; clientSecret: string }>> = {};
  for (const provider of AUTH_PROVIDERS) {
    const resolved = resolveAuthProvider(database, provider);
    if (resolved) providers[provider] = { clientId: resolved.clientId, clientSecret: resolved.clientSecret };
  }
  return providers;
}

/**
 * Cheap change-detection stamp for the effective provider configuration.
 * It never decrypts stored secrets: the encrypted blobs and update timestamps
 * change whenever a save rewrites them, and env credentials are hashed in for
 * providers without a stored row.
 */
export function authProviderStateStamp(database: Database.Database): string {
  const digest = createHash("sha256");
  for (const provider of AUTH_PROVIDERS) {
    const row = readRow(database, provider);
    if (row) {
      digest.update(
        `${provider}|db|${row.enabled}|${row.client_id ?? ""}|${row.client_secret_enc ?? ""}|${row.updated_at ?? 0};`,
      );
    } else {
      const env = envCredentials(provider);
      digest.update(
        env ? `${provider}|env|${env.clientId}|${env.clientSecret};` : `${provider}|off;`,
      );
    }
  }
  return digest.digest("hex");
}

export function enabledProviderFlags(database: Database.Database): { google: boolean; discord: boolean } {
  return {
    google: resolveAuthProvider(database, "google") !== null,
    discord: resolveAuthProvider(database, "discord") !== null,
  };
}

function userName(database: Database.Database, userId: string | null): string | null {
  if (!userId) return null;
  try {
    const row = database
      .prepare("SELECT name FROM user WHERE id = ?")
      .get(userId) as { name: string } | undefined;
    return row?.name ?? null;
  } catch {
    // The user table may not exist yet in minimal test databases.
    return null;
  }
}

function maskClientId(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= 12) return value.slice(0, 4) + "••••";
  return `${value.slice(0, 10)}••••${value.slice(-4)}`;
}

function redirectUriFor(provider: AuthProviderId): string {
  const baseURL = (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
  return `${baseURL}/api/auth/callback/${provider}`;
}

function viewFor(database: Database.Database, provider: AuthProviderId): AdminAuthProviderView {
  const row = readRow(database, provider);
  const resolved = resolveAuthProvider(database, provider);
  const stored = storedCredentials(row);
  const clientId = stored?.clientId ?? row?.client_id ?? null;
  return {
    provider,
    enabled: resolved !== null,
    stored: row !== null,
    configured: stored !== null,
    maskedClientId: maskClientId(clientId),
    secretSet: stored !== null,
    source: resolved?.source ?? null,
    redirectUri: redirectUriFor(provider),
    updatedAt: row?.updated_at ?? null,
    updatedBy: row?.updated_by ?? null,
    updatedByName: userName(database, row?.updated_by ?? null),
  };
}

export function getAdminAuthProviderSettings(database: Database.Database): AuthProviderSettingsResponse {
  const providers = Object.fromEntries(
    AUTH_PROVIDERS.map((provider) => [provider, viewFor(database, provider)]),
  ) as Record<AuthProviderId, AdminAuthProviderView>;
  const rows = readAllRows(database);
  const updatedAt = rows.reduce((max, row) => Math.max(max, row.updated_at ?? 0), 0);
  return { providers, updatedAt };
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

const MAX_CLIENT_ID_LENGTH = 256;
const MAX_CLIENT_SECRET_LENGTH = 512;

const providerInputSchema = z
  .object({
    enabled: z.boolean(),
    /** Omitted = keep current value; null = clear it. */
    clientId: z.string().trim().max(MAX_CLIENT_ID_LENGTH).nullable().optional(),
    /** Omitted = keep current value; a non-empty string replaces it. */
    clientSecret: z.string().max(MAX_CLIENT_SECRET_LENGTH).optional(),
    clearSecret: z.boolean().optional(),
  })
  .strict();

export const authProviderUpdateSchema = z
  .object({
    expectedUpdatedAt: z.number().int().nonnegative(),
    google: providerInputSchema.optional(),
    discord: providerInputSchema.optional(),
  })
  .strict();

export type AuthProviderUpdateInput = z.infer<typeof authProviderUpdateSchema>;

function settingsSnapshotStamp(database: Database.Database): number {
  return readAllRows(database).reduce((max, row) => Math.max(max, row.updated_at ?? 0), 0);
}

function validProviderText(provider: AuthProviderId, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CLIENT_ID_LENGTH) return false;
  if (provider === "google" && !trimmed.includes(".")) return false;
  return true;
}

export function updateAuthProviderSettings(
  database: Database.Database,
  actor: AuthSettingsActor,
  input: unknown,
): AuthProviderSettingsResponse {
  const parsed = authProviderUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new AuthProviderSettingsError(400, "invalid-request", "ข้อมูลการตั้งค่าไม่ถูกต้อง");
  }
  const data = parsed.data;
  const sections = [data.google, data.discord].filter((value) => value !== undefined);
  if (sections.length === 0) {
    throw new AuthProviderSettingsError(400, "invalid-request", "ไม่มีข้อมูลที่ต้องบันทึก");
  }
  for (const [provider, section] of [
    ["google", data.google],
    ["discord", data.discord],
  ] as const) {
    if (!section) continue;
    if (section.clearSecret === true && section.clientSecret !== undefined) {
      throw new AuthProviderSettingsError(
        400,
        "invalid-request",
        "เลือกได้อย่างเดียวระหว่างบันทึก Client Secret ใหม่หรือลบค่าเดิม",
      );
    }
    if (section.clientId !== undefined && section.clientId !== null) {
      const trimmed = section.clientId.trim();
      if (!trimmed || trimmed.length > MAX_CLIENT_ID_LENGTH) {
        throw new AuthProviderSettingsError(
          400,
          "invalid-request",
          `Client ID ของ ${provider === "google" ? "Google" : "Discord"} ไม่ถูกต้อง`,
        );
      }
      if (provider === "google" && !validProviderText(provider, trimmed)) {
        throw new AuthProviderSettingsError(
          400,
          "invalid-request",
          "Client ID ของ Google ต้องเป็นรูปแบบ ...apps.googleusercontent.com",
        );
      }
    }
  }

  database.transaction(() => {
    const currentStamp = settingsSnapshotStamp(database);
    if (currentStamp !== data.expectedUpdatedAt) {
      throw new AuthProviderSettingsError(
        409,
        "settings-conflict",
        "ข้อมูลถูกแก้ไขจากที่อื่น กรุณารีเฟรชแล้วลองใหม่",
      );
    }

    const now = nowMs();
    for (const provider of AUTH_PROVIDERS) {
      const section = data[provider];
      if (!section) continue;
      const row = readRow(database, provider);
      const stored = storedCredentials(row);

      let clientId = row?.client_id ?? null;
      let secretEnc = row?.client_secret_enc ?? null;

      if (section.clientId !== undefined) {
        clientId = section.clientId === null ? null : section.clientId.trim() || null;
      }
      if (section.clearSecret === true) {
        secretEnc = null;
      } else if (section.clientSecret !== undefined && section.clientSecret.trim()) {
        secretEnc = encryptSecret(section.clientSecret.trim());
      }

      if (section.enabled) {
        if (!clientId) {
          throw new AuthProviderSettingsError(
            400,
            "invalid-request",
            `กรุณาระบุ Client ID ของ ${provider === "google" ? "Google" : "Discord"} ก่อนเปิดใช้งาน`,
          );
        }
        const hasSecret = secretEnc !== null && decryptSecret(secretEnc) !== null;
        if (!hasSecret && !stored) {
          throw new AuthProviderSettingsError(
            400,
            "invalid-request",
            `กรุณาระบุ Client Secret ของ ${provider === "google" ? "Google" : "Discord"} ก่อนเปิดใช้งาน`,
          );
        }
        if (!hasSecret) {
          throw new AuthProviderSettingsError(
            400,
            "invalid-request",
            `Client Secret ของ ${provider === "google" ? "Google" : "Discord"} ถูกเก็บไว้ก่อนหน้านี้ แต่ไม่สามารถอ่านค่าได้ กรุณากรอกใหม่`,
          );
        }
      }

      const result = database
        .prepare(
          `INSERT INTO auth_provider_settings
             (provider, enabled, client_id, client_secret_enc, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(provider) DO UPDATE SET
             enabled = excluded.enabled,
             client_id = excluded.client_id,
             client_secret_enc = excluded.client_secret_enc,
             updated_at = excluded.updated_at,
             updated_by = excluded.updated_by`,
        )
        .run(
          provider,
          section.enabled ? 1 : 0,
          clientId,
          secretEnc,
          now,
          actor.id,
        );
      if (result.changes !== 1) {
        throw new AuthProviderSettingsError(
          409,
          "settings-conflict",
          "ข้อมูลถูกแก้ไขจากที่อื่น กรุณารีเฟรชแล้วลองใหม่",
        );
      }
    }
  }).immediate();

  return getAdminAuthProviderSettings(database);
}
