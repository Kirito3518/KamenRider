import type Database from "better-sqlite3";

/**
 * Lazy, additive schema for rental money and promotions in the auth database.
 *
 * `CREATE TABLE IF NOT EXISTS` covers new databases. Existing databases get
 * missing payment columns through idempotent `ALTER TABLE` statements, leaving
 * old rows on their original behavior until explicitly represented by new
 * ledger rows.
 */

const schemaReady = new WeakSet<object>();

const PAYMENT_COLUMN_ADDITIONS: readonly (readonly [string, string])[] = [
  [
    "pricing_mode",
    "TEXT NOT NULL DEFAULT 'regular' CHECK(pricing_mode IN ('regular','package'))",
  ],
  ["discount_satang", "INTEGER NOT NULL DEFAULT 0 CHECK(discount_satang >= 0)"],
  ["package_id", "TEXT"],
  ["package_name", "TEXT"],
  ["package_revision", "INTEGER"],
  [
    "package_refund_policy",
    "TEXT CHECK(package_refund_policy IS NULL OR package_refund_policy IN ('prorated','none'))",
  ],
];

export function ensureRentalSchema(database: Database.Database) {
  if (schemaReady.has(database)) return;
  database.exec(`
    CREATE TABLE IF NOT EXISTS rental_payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      machine_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      hourly_price_satang INTEGER NOT NULL CHECK(hourly_price_satang >= 100 AND hourly_price_satang % 100 = 0),
      duration_seconds INTEGER NOT NULL CHECK(duration_seconds > 0 AND duration_seconds % 3600 = 0),
      amount_satang INTEGER NOT NULL CHECK(amount_satang >= 0),
      extension_seconds INTEGER NOT NULL DEFAULT 0 CHECK(extension_seconds >= 0 AND extension_seconds % 3600 = 0),
      extension_satang INTEGER NOT NULL DEFAULT 0 CHECK(extension_satang >= 0),
      refunded_satang INTEGER NOT NULL DEFAULT 0 CHECK(refunded_satang >= 0),
      status TEXT NOT NULL CHECK(status IN ('pending','confirmed','rejected')),
      reject_reason TEXT,
      refunded_at INTEGER,
      refund_note TEXT,
      settled_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      pricing_mode TEXT NOT NULL DEFAULT 'regular' CHECK(pricing_mode IN ('regular','package')),
      discount_satang INTEGER NOT NULL DEFAULT 0 CHECK(discount_satang >= 0),
      package_id TEXT,
      package_name TEXT,
      package_revision INTEGER,
      package_refund_policy TEXT CHECK(package_refund_policy IS NULL OR package_refund_policy IN ('prorated','none'))
    );
    CREATE INDEX IF NOT EXISTS rental_payments_user ON rental_payments(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS rental_payments_unsettled ON rental_payments(settled_at) WHERE settled_at IS NULL;

    CREATE TABLE IF NOT EXISTS rental_payment_requests (
      userId TEXT NOT NULL,
      requestKey TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      paymentId TEXT NOT NULL,
      PRIMARY KEY(userId, requestKey)
    );

    CREATE TABLE IF NOT EXISTS rental_extension_payments (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL REFERENCES rental_payments(id),
      request_key TEXT NOT NULL,
      additional_seconds INTEGER NOT NULL CHECK(additional_seconds > 0 AND additional_seconds % 3600 = 0),
      amount_satang INTEGER NOT NULL CHECK(amount_satang >= 0),
      status TEXT NOT NULL CHECK(status IN ('charged','released')),
      created_at INTEGER NOT NULL,
      UNIQUE(payment_id, request_key)
    );

    CREATE TABLE IF NOT EXISTS rental_discounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      days_mask INTEGER NOT NULL CHECK(days_mask BETWEEN 1 AND 127),
      start_minute INTEGER NOT NULL CHECK(start_minute >= 0 AND start_minute < 1440),
      end_minute INTEGER NOT NULL CHECK(end_minute > 0 AND end_minute <= 1440),
      discount_percent INTEGER NOT NULL CHECK(discount_percent BETWEEN 1 AND 99),
      all_machines INTEGER NOT NULL DEFAULT 0 CHECK(all_machines IN (0,1)),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      revision INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(end_minute > start_minute)
    );
    CREATE INDEX IF NOT EXISTS rental_discounts_enabled ON rental_discounts(enabled);
    CREATE TABLE IF NOT EXISTS rental_discount_machines (
      discount_id TEXT NOT NULL REFERENCES rental_discounts(id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL,
      PRIMARY KEY(discount_id, machine_id)
    );

    CREATE TABLE IF NOT EXISTS rental_packages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      hours INTEGER NOT NULL CHECK(hours BETWEEN 1 AND 24),
      price_satang INTEGER NOT NULL CHECK(price_satang >= 100 AND price_satang % 100 = 0),
      refund_policy TEXT NOT NULL CHECK(refund_policy IN ('prorated','none')),
      days_mask INTEGER NOT NULL CHECK(days_mask BETWEEN 1 AND 127),
      start_minute INTEGER NOT NULL CHECK(start_minute >= 0 AND start_minute < 1440),
      end_minute INTEGER NOT NULL CHECK(end_minute > 0 AND end_minute <= 1440),
      all_machines INTEGER NOT NULL DEFAULT 0 CHECK(all_machines IN (0,1)),
      display_order INTEGER NOT NULL DEFAULT 0 CHECK(display_order >= 0),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      revision INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(end_minute > start_minute)
    );
    CREATE INDEX IF NOT EXISTS rental_packages_enabled ON rental_packages(enabled);
    CREATE TABLE IF NOT EXISTS rental_package_machines (
      package_id TEXT NOT NULL REFERENCES rental_packages(id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL,
      PRIMARY KEY(package_id, machine_id)
    );

    CREATE TABLE IF NOT EXISTS rental_payment_slots (
      payment_id TEXT NOT NULL REFERENCES rental_payments(id) ON DELETE CASCADE,
      slot_index INTEGER NOT NULL CHECK(slot_index >= 0),
      starts_at_ms INTEGER NOT NULL,
      ends_at_ms INTEGER NOT NULL,
      regular_satang INTEGER NOT NULL CHECK(regular_satang >= 0),
      discount_satang INTEGER NOT NULL DEFAULT 0 CHECK(discount_satang >= 0),
      charged_satang INTEGER NOT NULL CHECK(charged_satang >= 0),
      applied_discounts TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY(payment_id, slot_index),
      CHECK(ends_at_ms > starts_at_ms)
    );
  `);

  const existing = new Set(
    (
      database.prepare("PRAGMA table_info(rental_payments)").all() as {
        name: string;
      }[]
    ).map((column) => column.name),
  );
  for (const [name, definition] of PAYMENT_COLUMN_ADDITIONS) {
    if (!existing.has(name)) {
      database.exec(`ALTER TABLE rental_payments ADD COLUMN ${name} ${definition}`);
    }
  }
  schemaReady.add(database);
}
