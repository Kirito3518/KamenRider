import type Database from "better-sqlite3";
import {
  apiJsonError,
  guardApi,
  noStoreJson,
  readJsonObject,
} from "@/lib/api-guard";
import { getAuth } from "@/lib/auth";
import {
  AuthProviderSettingsError,
  getAdminAuthProviderSettings,
  updateAuthProviderSettings,
} from "@/lib/auth-provider-settings";

/**
 * Admin management for Google/Discord login. Client secrets are encrypted at
 * rest and never returned; only masked values reach the browser. Saving here
 * takes effect immediately because `getAuth()` rebuilds the auth instance
 * when the provider configuration changes.
 */

async function authDatabase(): Promise<Database.Database> {
  const auth = await getAuth();
  return auth.options.database as unknown as Database.Database;
}

function mapAuthSettingsError(error: unknown): Response | null {
  if (error instanceof AuthProviderSettingsError) {
    return noStoreJson({ error: error.message, code: error.code }, error.status);
  }
  return null;
}

export async function GET(request: Request) {
  try {
    await guardApi(request, { admin: true });
    const database = await authDatabase();
    return noStoreJson(getAdminAuthProviderSettings(database));
  } catch (error) {
    return apiJsonError(error, mapAuthSettingsError);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await guardApi(request, { admin: true });
    const body = await readJsonObject(request);
    const database = await authDatabase();
    return noStoreJson(
      updateAuthProviderSettings(database, { id: actor.id, name: actor.name }, body),
    );
  } catch (error) {
    return apiJsonError(error, mapAuthSettingsError);
  }
}
