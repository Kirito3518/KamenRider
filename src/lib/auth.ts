import { betterAuth, type BetterAuthOptions } from "better-auth";
import { username } from "better-auth/plugins";
import { getMigrations } from "better-auth/db/migration";
import Database from "better-sqlite3";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { connection } from "next/server";
import { createAvatarAllocator } from "@/lib/avatar-assignment";
import { defaultAvatars } from "@/lib/avatars";
import { roleField } from "@/lib/auth-schema";
import {
  authProviderStateStamp,
  ensureAuthProviderSettingsSchema,
  resolveSocialProviders,
} from "@/lib/auth-provider-settings";

export type AuthInstance = Awaited<ReturnType<typeof getAuth>>;

/**
 * Google/Discord login is configurable from the admin settings page. The
 * resolved provider configuration lives in `auth_provider_settings` (with
 * legacy env-var fallback) and `getAuth` rebuilds the better-auth instance as
 * soon as it changes, so settings apply without a server restart.
 */
export function enabledProviderFlags(auth: AuthInstance): { google: boolean; discord: boolean } {
  const providers =
    (auth.options as { socialProviders?: Record<string, unknown> }).socialProviders ?? {};
  return {
    google: "google" in providers,
    discord: "discord" in providers,
  };
}

// The SQLite handle is shared across better-auth rebuilds so admin provider
// changes never leak connections. It is opened lazily at request time so
// builds never create databases or need secrets.
let sharedDatabase: Database.Database | undefined;
function openDatabase(): Database.Database {
  if (sharedDatabase) return sharedDatabase;
  const dbPath = resolve(
    /* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH ||
      "data/auth.sqlite",
  );
  mkdirSync(dirname(dbPath), { recursive: true });
  sharedDatabase = new Database(dbPath);
  sharedDatabase.pragma("journal_mode = WAL");
  sharedDatabase.pragma("foreign_keys = ON");
  return sharedDatabase;
}

let instance: ReturnType<typeof initialize> | undefined;
let instanceStamp: string | null = null;

function initialize() {
  const production = process.env.NODE_ENV === "production";
  let secret = process.env.BETTER_AUTH_SECRET;
  const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  if (
    production &&
    (!secret || secret.length < 32 || !process.env.BETTER_AUTH_URL)
  ) {
    throw new Error(
      "Set BETTER_AUTH_URL and BETTER_AUTH_SECRET (at least 32 characters) before starting production.",
    );
  }
  const database = openDatabase();
  const dbPath = resolve(
    /* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH ||
      "data/auth.sqlite",
  );
  if (!secret) {
    const secretPath = resolve(dirname(dbPath), ".auth-secret");
    try {
      secret = readFileSync(secretPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      try {
        writeFileSync(secretPath, randomBytes(48).toString("base64url"), {
          flag: "wx",
          mode: 0o600,
        });
      } catch (writeError) {
        if ((writeError as NodeJS.ErrnoException).code !== "EEXIST")
          throw writeError;
      }
      secret = readFileSync(secretPath, "utf8");
    }
  }
  const assignAvatar = createAvatarAllocator(database, defaultAvatars);
  ensureAuthProviderSettingsSchema(database);
  const socialProviders = resolveSocialProviders(database);
  const options = {
    appName: "KamanRaiderPlay",
    baseURL,
    secret,
    database,
    user: {
      additionalFields: {
        balanceSatang: { type: "number", required: true, defaultValue: 0, input: false },
        role: roleField,
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    socialProviders,
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        allowDifferentEmails: true,
        allowUnlinkingAll: false,
        updateUserInfoOnLink: true,
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    databaseHooks: {
      user: {
        create: { before: async user => ({ data: { ...user, image: assignAvatar(user.image) } }) },
        // A provider with no photo must not erase an existing profile image.
        update: { before: async user => ({ data: { ...user, image: user.image || undefined } }) },
      },
    },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 100 },
    plugins: [username()],
  } satisfies BetterAuthOptions;
  return getMigrations(options).then(async migration => {
    await migration.runMigrations();
    database.transaction(() => {
      const users = database.prepare("SELECT id FROM user WHERE image IS NULL OR trim(image) = '' ORDER BY createdAt, id").all() as { id: string }[];
      const update = database.prepare("UPDATE user SET image = ? WHERE id = ?");
      for (const user of users) update.run(assignAvatar(null), user.id);
    })();
    return betterAuth(options);
  });
}

/**
 * Returns the better-auth instance, rebuilding it whenever the administrable
 * Google/Discord settings change. Changes therefore apply immediately to new
 * requests without a server restart.
 */
export async function getAuth() {
  await connection();
  if (!instance) {
    instance = initialize();
  }
  const auth = await instance;
  const database = auth.options.database as unknown as Database.Database;
  const stamp = authProviderStateStamp(database);
  if (instanceStamp !== null && stamp !== instanceStamp) {
    instanceStamp = stamp;
    instance = initialize();
    return instance;
  }
  instanceStamp = stamp;
  return instance;
}
