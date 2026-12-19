import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { ensureRentalSchema } from "@/lib/rental-schema";
import {
  nextScheduleChangeMs,
  scheduleMatchesAt,
} from "@/lib/rental-promotion-schedule";
import type {
  PublicRentalDiscount,
  PublicRentalPackage,
  RentalDiscountInput,
  RentalDiscountRule,
  RentalPackageInput,
  RentalPackageRule,
  RentalPromotionAdminResponse,
  RentalPromotionsResponse,
  RentalRefundPolicy,
} from "@/lib/rental-promotion-types";

export class RentalPromotionError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "RentalPromotionError";
    this.code = code;
    this.status = status;
  }
}

type DiscountRow = {
  id: string;
  name: string;
  days_mask: number;
  start_minute: number;
  end_minute: number;
  discount_percent: number;
  all_machines: number;
  enabled: number;
  revision: number;
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
};

type PackageRow = {
  id: string;
  name: string;
  hours: number;
  price_satang: number;
  refund_policy: RentalRefundPolicy;
  days_mask: number;
  start_minute: number;
  end_minute: number;
  all_machines: number;
  display_order: number;
  enabled: number;
  revision: number;
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
};

type MachineLinkRow = { rule_id: string; machine_id: string };

function bodyRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new RentalPromotionError("invalid-request", "ข้อมูลคำขอไม่ถูกต้อง");
  return body as Record<string, unknown>;
}

function rejectUnexpected(body: Record<string, unknown>, allowed: string[]) {
  const allowedSet = new Set(allowed);
  if (Object.keys(body).some((key) => !allowedSet.has(key)))
    throw new RentalPromotionError("invalid-request", "มีช่องข้อมูลที่ไม่รองรับ");
}

function requiredBoolean(value: unknown, label: string) {
  if (typeof value !== "boolean")
    throw new RentalPromotionError("invalid-request", `${label}ไม่ถูกต้อง`);
  return value;
}

function requiredInteger(
  value: unknown,
  label: string,
  min: number,
  max: number,
) {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
    throw new RentalPromotionError(
      "invalid-request",
      `${label}ต้องเป็นจำนวนเต็ม ${min}–${max}`,
    );
  return value as number;
}

function requiredName(value: unknown) {
  if (typeof value !== "string")
    throw new RentalPromotionError("invalid-request", "กรุณากรอกชื่อโปรโมชั่น");
  const name = value.trim();
  if (!name || name.length > 80)
    throw new RentalPromotionError(
      "invalid-request",
      "ชื่อโปรโมชั่นต้องยาว 1–80 ตัวอักษร",
    );
  return name;
}

function parseMachineIds(value: unknown, allMachines: boolean) {
  if (allMachines) return [] as string[];
  if (!Array.isArray(value) || value.length === 0)
    throw new RentalPromotionError(
      "invalid-request",
      "กรุณาเลือกอย่างน้อย 1 เครื่อง หรือเลือกใช้กับทุกเครื่อง",
    );
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || item.length > 128)
      throw new RentalPromotionError("invalid-request", "รายการเครื่องไม่ถูกต้อง");
    ids.add(item.trim());
  }
  if (ids.size > 500)
    throw new RentalPromotionError("invalid-request", "เลือกเครื่องได้ไม่เกิน 500 เครื่อง");
  return [...ids];
}

function parseSchedule(body: Record<string, unknown>) {
  const daysMask = requiredInteger(body.daysMask, "วันที่ใช้ได้", 1, 127);
  const startMinute = requiredInteger(body.startMinute, "เวลาเริ่ม", 0, 1_439);
  const endMinute = requiredInteger(body.endMinute, "เวลาสิ้นสุด", 1, 1_440);
  if (endMinute <= startMinute)
    throw new RentalPromotionError(
      "invalid-request",
      "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม และไม่ข้ามเที่ยงคืน",
    );
  return { daysMask, startMinute, endMinute };
}

export function parseRentalDiscountInput(body: unknown): RentalDiscountInput {
  const record = bodyRecord(body);
  rejectUnexpected(record, [
    "name",
    "daysMask",
    "startMinute",
    "endMinute",
    "discountPercent",
    "allMachines",
    "machineIds",
    "enabled",
  ]);
  const schedule = parseSchedule(record);
  const allMachines = requiredBoolean(record.allMachines, "ขอบเขตเครื่อง");
  return {
    name: requiredName(record.name),
    ...schedule,
    discountPercent: requiredInteger(record.discountPercent, "เปอร์เซ็นต์ส่วนลด", 1, 99),
    allMachines,
    machineIds: parseMachineIds(record.machineIds, allMachines),
    enabled: requiredBoolean(record.enabled, "สถานะเปิดใช้งาน"),
  };
}

export function parseRentalPackageInput(body: unknown): RentalPackageInput {
  const record = bodyRecord(body);
  rejectUnexpected(record, [
    "name",
    "hours",
    "priceSatang",
    "refundPolicy",
    "daysMask",
    "startMinute",
    "endMinute",
    "allMachines",
    "machineIds",
    "displayOrder",
    "enabled",
  ]);
  const schedule = parseSchedule(record);
  const allMachines = requiredBoolean(record.allMachines, "ขอบเขตเครื่อง");
  const priceSatang = requiredInteger(record.priceSatang, "ราคาเหมา", 100, 100_000_000);
  if (priceSatang % 100 !== 0)
    throw new RentalPromotionError(
      "invalid-request",
      "ราคาเหมาต้องเป็นจำนวนเต็มบาท",
    );
  if (record.refundPolicy !== "prorated" && record.refundPolicy !== "none")
    throw new RentalPromotionError(
      "invalid-request",
      "กรุณาเลือกนโยบายคืนเงินเมื่อเลิกก่อนเวลา",
    );
  return {
    name: requiredName(record.name),
    hours: requiredInteger(record.hours, "จำนวนชั่วโมงแพ็กเกจ", 1, 24),
    priceSatang,
    refundPolicy: record.refundPolicy,
    ...schedule,
    allMachines,
    machineIds: parseMachineIds(record.machineIds, allMachines),
    displayOrder: requiredInteger(record.displayOrder, "ลำดับการแสดงผล", 0, 9_999),
    enabled: requiredBoolean(record.enabled, "สถานะเปิดใช้งาน"),
  };
}

function machineLinkMap(
  database: Database.Database,
  table: "rental_discount_machines" | "rental_package_machines",
  keyColumn: "discount_id" | "package_id",
) {
  const rows = database
    .prepare(`SELECT ${keyColumn} AS rule_id, machine_id FROM ${table}`)
    .all() as MachineLinkRow[];
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const list = map.get(row.rule_id) ?? [];
    list.push(row.machine_id);
    map.set(row.rule_id, list);
  }
  return map;
}

function mapDiscount(row: DiscountRow, machineIds: string[]): RentalDiscountRule {
  return {
    id: row.id,
    name: row.name,
    daysMask: row.days_mask,
    startMinute: row.start_minute,
    endMinute: row.end_minute,
    discountPercent: row.discount_percent,
    allMachines: row.all_machines === 1,
    machineIds: row.all_machines === 1 ? [] : machineIds,
    enabled: row.enabled === 1,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPackage(row: PackageRow, machineIds: string[]): RentalPackageRule {
  return {
    id: row.id,
    name: row.name,
    hours: row.hours,
    priceSatang: row.price_satang,
    refundPolicy: row.refund_policy,
    daysMask: row.days_mask,
    startMinute: row.start_minute,
    endMinute: row.end_minute,
    allMachines: row.all_machines === 1,
    machineIds: row.all_machines === 1 ? [] : machineIds,
    displayOrder: row.display_order,
    enabled: row.enabled === 1,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function readDiscountRows(database: Database.Database) {
  return database
    .prepare("SELECT * FROM rental_discounts ORDER BY created_at DESC, rowid DESC")
    .all() as DiscountRow[];
}

function readPackageRows(database: Database.Database) {
  return database
    .prepare(
      "SELECT * FROM rental_packages ORDER BY display_order ASC, updated_at DESC, rowid DESC",
    )
    .all() as PackageRow[];
}

function allDiscountRules(database: Database.Database) {
  const links = machineLinkMap(
    database,
    "rental_discount_machines",
    "discount_id",
  );
  return readDiscountRows(database).map((row) =>
    mapDiscount(row, links.get(row.id) ?? []),
  );
}

function allPackageRules(database: Database.Database) {
  const links = machineLinkMap(
    database,
    "rental_package_machines",
    "package_id",
  );
  return readPackageRows(database).map((row) =>
    mapPackage(row, links.get(row.id) ?? []),
  );
}

export function listAdminRentalPromotions(
  database: Database.Database,
): RentalPromotionAdminResponse {
  ensureRentalSchema(database);
  return {
    discounts: allDiscountRules(database),
    packages: allPackageRules(database),
  };
}

function assertRuleAppliesToMachine(
  rule: { allMachines: boolean; machineIds: string[] },
  machineId: string,
) {
  return rule.allMachines || rule.machineIds.includes(machineId);
}

/** All enabled hourly discount rules, regardless of schedule, for one machine. */
export function listDiscountRulesForMachine(
  database: Database.Database,
  machineId: string,
): RentalDiscountRule[] {
  ensureRentalSchema(database);
  return allDiscountRules(database).filter(
    (rule) =>
      rule.enabled &&
      scheduleIsValid(rule) &&
      assertRuleAppliesToMachine(rule, machineId),
  );
}

/** All enabled package rules for one machine, regardless of schedule. */
export function listPackageRulesForMachine(
  database: Database.Database,
  machineId: string,
): RentalPackageRule[] {
  ensureRentalSchema(database);
  return allPackageRules(database)
    .filter(
      (rule) =>
        rule.enabled &&
        scheduleIsValid(rule) &&
        assertRuleAppliesToMachine(rule, machineId),
    )
    .sort(
      (left, right) =>
        left.displayOrder - right.displayOrder ||
        right.updatedAt - left.updatedAt ||
        left.id.localeCompare(right.id),
    );
}

function scheduleIsValid(rule: {
  daysMask: number;
  startMinute: number;
  endMinute: number;
}) {
  return (
    Number.isInteger(rule.daysMask) &&
    rule.daysMask >= 1 &&
    rule.daysMask <= 127 &&
    Number.isInteger(rule.startMinute) &&
    Number.isInteger(rule.endMinute) &&
    rule.startMinute >= 0 &&
    rule.startMinute < rule.endMinute &&
    rule.endMinute <= 1_440
  );
}

export type ResolvedPackage =
  | { ok: true; rule: RentalPackageRule }
  | { ok: false; code: "package-unavailable" | "package-changed" };

/**
 * Verifies that a package is enabled, applies to this machine, is inside its
 * purchase window at `nowMs`, and matches the revision the renter saw.
 */
export function resolvePackageSelection(
  database: Database.Database,
  input: { packageId: string; packageRevision: number; machineId: string; nowMs: number },
): ResolvedPackage {
  ensureRentalSchema(database);
  const row = database
    .prepare("SELECT * FROM rental_packages WHERE id = ?")
    .get(input.packageId) as PackageRow | undefined;
  if (!row) return { ok: false, code: "package-unavailable" };
  const links = database
    .prepare(
      "SELECT machine_id FROM rental_package_machines WHERE package_id = ?",
    )
    .all(row.id) as { machine_id: string }[];
  const rule = mapPackage(row, links.map((link) => link.machine_id));
  if (
    !rule.enabled ||
    !scheduleIsValid(rule) ||
    !assertRuleAppliesToMachine(rule, input.machineId) ||
    !scheduleMatchesAt(rule, input.nowMs)
  )
    return { ok: false, code: "package-unavailable" };
  if (rule.revision !== input.packageRevision)
    return { ok: false, code: "package-changed" };
  return { ok: true, rule };
}

export function getPublicRentalPromotions(
  database: Database.Database,
  nowMs = Date.now(),
): RentalPromotionsResponse {
  ensureRentalSchema(database);
  const discounts = allDiscountRules(database).filter(
    (rule) => rule.enabled && scheduleIsValid(rule),
  );
  const packages = allPackageRules(database).filter(
    (rule) => rule.enabled && scheduleIsValid(rule),
  );
  const refreshAtMs = nextScheduleChangeMs(
    [...discounts, ...packages],
    nowMs,
  );
  const publicDiscount = (rule: RentalDiscountRule): PublicRentalDiscount => ({
    id: rule.id,
    name: rule.name,
    daysMask: rule.daysMask,
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
    discountPercent: rule.discountPercent,
    allMachines: rule.allMachines,
    machineIds: rule.machineIds,
    enabled: rule.enabled,
    revision: rule.revision,
  });
  const publicPackage = (rule: RentalPackageRule): PublicRentalPackage => ({
    id: rule.id,
    name: rule.name,
    hours: rule.hours,
    priceSatang: rule.priceSatang,
    refundPolicy: rule.refundPolicy,
    daysMask: rule.daysMask,
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
    allMachines: rule.allMachines,
    machineIds: rule.machineIds,
    displayOrder: rule.displayOrder,
    enabled: rule.enabled,
    revision: rule.revision,
  });
  return {
    discounts: discounts
      .filter((rule) => scheduleMatchesAt(rule, nowMs))
      .sort(
        (left, right) =>
          right.discountPercent - left.discountPercent ||
          right.updatedAt - left.updatedAt ||
          left.id.localeCompare(right.id),
      )
      .map(publicDiscount),
    packages: packages
      .filter((rule) => scheduleMatchesAt(rule, nowMs))
      .sort(
        (left, right) =>
          left.displayOrder - right.displayOrder ||
          right.updatedAt - left.updatedAt ||
          left.id.localeCompare(right.id),
      )
      .map(publicPackage),
    serverTimeUtc: new Date(nowMs).toISOString(),
    refreshAtUtc: refreshAtMs === null ? null : new Date(refreshAtMs).toISOString(),
  };
}

function replaceMachineLinks(
  database: Database.Database,
  table: "rental_discount_machines" | "rental_package_machines",
  keyColumn: "discount_id" | "package_id",
  ruleId: string,
  machineIds: string[],
) {
  database.prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`).run(ruleId);
  const insert = database.prepare(
    `INSERT INTO ${table}(${keyColumn}, machine_id) VALUES(?, ?)`,
  );
  for (const machineId of machineIds) insert.run(ruleId, machineId);
}

export function createDiscountRule(
  database: Database.Database,
  input: RentalDiscountInput,
  actorId: string,
  now = Date.now(),
): RentalDiscountRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const id = randomUUID();
      database
        .prepare(
          `INSERT INTO rental_discounts(
             id, name, days_mask, start_minute, end_minute, discount_percent,
             all_machines, enabled, revision, created_by, updated_by, created_at, updated_at
           ) VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?)`,
        )
        .run(
          id,
          input.name,
          input.daysMask,
          input.startMinute,
          input.endMinute,
          input.discountPercent,
          input.allMachines ? 1 : 0,
          input.enabled ? 1 : 0,
          actorId,
          actorId,
          now,
          now,
        );
      replaceMachineLinks(
        database,
        "rental_discount_machines",
        "discount_id",
        id,
        input.allMachines ? [] : input.machineIds,
      );
      return allDiscountRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function updateDiscountRule(
  database: Database.Database,
  id: string,
  input: RentalDiscountInput,
  actorId: string,
  now = Date.now(),
): RentalDiscountRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const existing = database
        .prepare("SELECT id FROM rental_discounts WHERE id = ?")
        .get(id);
      if (!existing)
        throw new RentalPromotionError("not-found", "ไม่พบส่วนลดรายชั่วโมงนี้", 404);
      database
        .prepare(
          `UPDATE rental_discounts SET
             name=?, days_mask=?, start_minute=?, end_minute=?, discount_percent=?,
             all_machines=?, enabled=?, revision=revision+1, updated_by=?, updated_at=?
           WHERE id=?`,
        )
        .run(
          input.name,
          input.daysMask,
          input.startMinute,
          input.endMinute,
          input.discountPercent,
          input.allMachines ? 1 : 0,
          input.enabled ? 1 : 0,
          actorId,
          now,
          id,
        );
      replaceMachineLinks(
        database,
        "rental_discount_machines",
        "discount_id",
        id,
        input.allMachines ? [] : input.machineIds,
      );
      return allDiscountRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function setDiscountEnabled(
  database: Database.Database,
  id: string,
  enabled: boolean,
  actorId: string,
  now = Date.now(),
): RentalDiscountRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const result = database
        .prepare(
          `UPDATE rental_discounts
           SET enabled=?, revision=revision+1, updated_by=?, updated_at=?
           WHERE id=?`,
        )
        .run(enabled ? 1 : 0, actorId, now, id);
      if (result.changes !== 1)
        throw new RentalPromotionError("not-found", "ไม่พบส่วนลดรายชั่วโมงนี้", 404);
      return allDiscountRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function deleteDiscountRule(database: Database.Database, id: string) {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      database
        .prepare("DELETE FROM rental_discount_machines WHERE discount_id = ?")
        .run(id);
      const result = database
        .prepare("DELETE FROM rental_discounts WHERE id = ?")
        .run(id);
      if (result.changes !== 1)
        throw new RentalPromotionError("not-found", "ไม่พบส่วนลดรายชั่วโมงนี้", 404);
      return { deleted: true };
    })
    .immediate();
}

export function createPackageRule(
  database: Database.Database,
  input: RentalPackageInput,
  actorId: string,
  now = Date.now(),
): RentalPackageRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const id = randomUUID();
      database
        .prepare(
          `INSERT INTO rental_packages(
             id, name, hours, price_satang, refund_policy, days_mask,
             start_minute, end_minute, all_machines, display_order, enabled,
             revision, created_by, updated_by, created_at, updated_at
           ) VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`,
        )
        .run(
          id,
          input.name,
          input.hours,
          input.priceSatang,
          input.refundPolicy,
          input.daysMask,
          input.startMinute,
          input.endMinute,
          input.allMachines ? 1 : 0,
          input.displayOrder,
          input.enabled ? 1 : 0,
          actorId,
          actorId,
          now,
          now,
        );
      replaceMachineLinks(
        database,
        "rental_package_machines",
        "package_id",
        id,
        input.allMachines ? [] : input.machineIds,
      );
      return allPackageRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function updatePackageRule(
  database: Database.Database,
  id: string,
  input: RentalPackageInput,
  actorId: string,
  now = Date.now(),
): RentalPackageRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const existing = database
        .prepare("SELECT id FROM rental_packages WHERE id = ?")
        .get(id);
      if (!existing)
        throw new RentalPromotionError("not-found", "ไม่พบแพ็กเกจนี้", 404);
      database
        .prepare(
          `UPDATE rental_packages SET
             name=?, hours=?, price_satang=?, refund_policy=?, days_mask=?,
             start_minute=?, end_minute=?, all_machines=?, display_order=?,
             enabled=?, revision=revision+1, updated_by=?, updated_at=?
           WHERE id=?`,
        )
        .run(
          input.name,
          input.hours,
          input.priceSatang,
          input.refundPolicy,
          input.daysMask,
          input.startMinute,
          input.endMinute,
          input.allMachines ? 1 : 0,
          input.displayOrder,
          input.enabled ? 1 : 0,
          actorId,
          now,
          id,
        );
      replaceMachineLinks(
        database,
        "rental_package_machines",
        "package_id",
        id,
        input.allMachines ? [] : input.machineIds,
      );
      return allPackageRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function setPackageEnabled(
  database: Database.Database,
  id: string,
  enabled: boolean,
  actorId: string,
  now = Date.now(),
): RentalPackageRule {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      const result = database
        .prepare(
          `UPDATE rental_packages
           SET enabled=?, revision=revision+1, updated_by=?, updated_at=?
           WHERE id=?`,
        )
        .run(enabled ? 1 : 0, actorId, now, id);
      if (result.changes !== 1)
        throw new RentalPromotionError("not-found", "ไม่พบแพ็กเกจนี้", 404);
      return allPackageRules(database).find((rule) => rule.id === id)!;
    })
    .immediate();
}

export function deletePackageRule(database: Database.Database, id: string) {
  ensureRentalSchema(database);
  return database
    .transaction(() => {
      database
        .prepare("DELETE FROM rental_package_machines WHERE package_id = ?")
        .run(id);
      const result = database
        .prepare("DELETE FROM rental_packages WHERE id = ?")
        .run(id);
      if (result.changes !== 1)
        throw new RentalPromotionError("not-found", "ไม่พบแพ็กเกจนี้", 404);
      return { deleted: true };
    })
    .immediate();
}

/** Parse the tiny `{enabled: boolean}` body used by the enable toggle route. */
export function parseEnabledBody(body: unknown) {
  const record = bodyRecord(body);
  rejectUnexpected(record, ["enabled"]);
  return requiredBoolean(record.enabled, "สถานะเปิดใช้งาน");
}
