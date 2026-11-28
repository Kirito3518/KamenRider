import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authProviderStateStamp,
  AuthProviderSettingsError,
  enabledProviderFlags,
  ensureAuthProviderSettingsSchema,
  getAdminAuthProviderSettings,
  resolveAuthProvider,
  resolveSocialProviders,
  updateAuthProviderSettings,
} from "@/lib/auth-provider-settings";

const ACTOR = { id: "admin-1", name: "Admin One" };

describe("auth provider settings", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    ensureAuthProviderSettingsSchema(db);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    db.close();
  });

  it("falls back to env vars when no row is stored", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "env-client-id.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "env-secret");

    expect(resolveAuthProvider(db, "google")).toEqual({
      clientId: "env-client-id.apps.googleusercontent.com",
      clientSecret: "env-secret",
      source: "environment",
    });
    expect(enabledProviderFlags(db)).toEqual({ google: true, discord: false });
    expect(resolveSocialProviders(db)).toMatchObject({
      google: { clientId: "env-client-id.apps.googleusercontent.com" },
    });
  });

  it("stores credentials, masks them, and changes the effective config immediately", () => {
    const before = authProviderStateStamp(db);
    const response = updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: 0,
      google: {
        enabled: true,
        clientId: "1234-abc.apps.googleusercontent.com",
        clientSecret: "super-secret",
      },
    });

    expect(response.providers.google.enabled).toBe(true);
    expect(response.providers.google.configured).toBe(true);
    expect(response.providers.google.source).toBe("database");
    expect(response.providers.google.redirectUri).toBe(
      "http://localhost:3000/api/auth/callback/google",
    );
    expect(response.providers.google.maskedClientId).not.toContain(
      "1234-abc.apps.googleusercontent.com",
    );

    const raw = JSON.stringify(response);
    expect(raw).not.toContain("super-secret");

    expect(resolveSocialProviders(db)).toMatchObject({
      google: { clientId: "1234-abc.apps.googleusercontent.com" },
    });
    expect(authProviderStateStamp(db)).not.toBe(before);
    expect(response.updatedAt).toBeGreaterThan(0);
  });

  it("lets a stored disabled row override env vars", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "env-client-id.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "env-secret");

    updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: 0,
      google: {
        enabled: false,
        clientId: "stored-id.apps.googleusercontent.com",
        clientSecret: "stored-secret",
      },
    });

    expect(resolveAuthProvider(db, "google")).toBeNull();
    expect(enabledProviderFlags(db).google).toBe(false);
  });

  it("rejects enabling a provider without a secret", () => {
    expect(() =>
      updateAuthProviderSettings(db, ACTOR, {
        expectedUpdatedAt: 0,
        discord: { enabled: true, clientId: "123456789" },
      }),
    ).toThrowError(AuthProviderSettingsError);
    expect(resolveAuthProvider(db, "discord")).toBeNull();
  });

  it("rejects stale snapshots with a conflict error", () => {
    updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: 0,
      discord: { enabled: true, clientId: "123456789", clientSecret: "abc" },
    });

    expect(() =>
      updateAuthProviderSettings(db, ACTOR, {
        expectedUpdatedAt: 0,
        discord: { enabled: false },
      }),
    ).toThrowError(/แก้ไขจากที่อื่น/);
    expect(resolveAuthProvider(db, "discord")).not.toBeNull();
  });

  it("keeps the stored secret when only the client id changes", () => {
    const first = updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: 0,
      discord: { enabled: true, clientId: "111", clientSecret: "first-secret" },
    });

    updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: first.updatedAt,
      discord: { enabled: true, clientId: "222" },
    });

    const resolved = resolveAuthProvider(db, "discord");
    expect(resolved?.clientId).toBe("222");
    expect(resolved?.clientSecret).toBe("first-secret");
  });

  it("exposes updatedBy and updatedAt for audit display", () => {
    const response = updateAuthProviderSettings(db, ACTOR, {
      expectedUpdatedAt: 0,
      google: {
        enabled: true,
        clientId: "1234-abc.apps.googleusercontent.com",
        clientSecret: "super-secret",
      },
    });

    expect(response.providers.google.updatedBy).toBe("admin-1");
    expect(response.providers.google.updatedAt).toBeGreaterThan(0);
    expect(getAdminAuthProviderSettings(db).updatedAt).toBe(response.updatedAt);
  });
});
