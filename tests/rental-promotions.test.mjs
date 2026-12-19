import assert from "node:assert/strict";
import { test } from "vitest";
import Database from "better-sqlite3";
import {
  bangkokDayAndMinute,
  nextScheduleChangeMs,
  nextWeeklyOccurrenceMs,
  scheduleMatchesAt,
} from "../src/lib/rental-promotion-schedule.ts";
import {
  buildPackageQuote,
  buildRegularQuote,
} from "../src/lib/rental-pricing.ts";
import {
  createDiscountRule,
  createPackageRule,
  deleteDiscountRule,
  getPublicRentalPromotions,
  listDiscountRulesForMachine,
  parseEnabledBody,
  parseRentalDiscountInput,
  parseRentalPackageInput,
  resolvePackageSelection,
  setDiscountEnabled,
  updateDiscountRule,
  updatePackageRule,
} from "../src/lib/rental-promotions.ts";
import {
  chargeRental,
  chargeRentalExtension,
  confirmRentalPayment,
  ensureRentalSchema,
  getRentalPayment,
  rejectAndRefundRentalPayment,
  settleRentalRefunds,
} from "../src/lib/rental-payments.ts";

const HOUR_MS = 3_600_000;
/** Monday 2026-11-16 00:00 in Bangkok (Sunday 17:00 UTC). */
const MONDAY_MIDNIGHT = Date.parse("2026-11-15T17:00:00.000Z");
const ALL_DAYS = 127;

function fixture(balanceSatang = 400_000) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(
    "CREATE TABLE user(id TEXT PRIMARY KEY, balanceSatang INTEGER NOT NULL DEFAULT 0, updatedAt TEXT);",
  );
  db.prepare("INSERT INTO user(id, balanceSatang, updatedAt) VALUES (?, ?, ?)").run(
    "renter",
    balanceSatang,
    new Date(0).toISOString(),
  );
  ensureRentalSchema(db);
  return db;
}

function balance(db) {
  return db.prepare("SELECT balanceSatang FROM user WHERE id='renter'").get().balanceSatang;
}

function discountInput(overrides = {}) {
  return {
    name: "ลดช่วงเช้า",
    daysMask: 1,
    startMinute: 0,
    endMinute: 60,
    discountPercent: 40,
    allMachines: true,
    machineIds: [],
    enabled: true,
    ...overrides,
  };
}

function packageInput(overrides = {}) {
  return {
    name: "ราคาเหมา 5 ชม.",
    hours: 5,
    priceSatang: 19_900,
    refundPolicy: "prorated",
    daysMask: 1,
    startMinute: 0,
    endMinute: 60,
    allMachines: true,
    machineIds: [],
    displayOrder: 0,
    enabled: true,
    ...overrides,
  };
}

function pricedRules(db, machineId) {
  return listDiscountRulesForMachine(db, machineId).map((rule) => ({
    id: rule.id,
    name: rule.name,
    revision: rule.revision,
    discountPercent: rule.discountPercent,
    updatedAt: rule.updatedAt,
    daysMask: rule.daysMask,
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
  }));
}

function resolvePackageQuote(db, packageId, machineId, nowMs, packageRevision = 1) {
  const resolved = resolvePackageSelection(db, {
    packageId,
    packageRevision,
    machineId,
    nowMs,
  });
  assert.equal(resolved.ok, true);
  return buildPackageQuote({ pkg: resolved.rule, nowMs });
}

function leaseSnapshot(paymentId, startsAtMs, endedAtMs) {
  return {
    id: paymentId,
    paymentId,
    state: "completed",
    startsAtUtc: new Date(startsAtMs).toISOString(),
    endedAtUtc: new Date(endedAtMs).toISOString(),
  };
}

test("Bangkok weekly schedules match days, minute bounds and next occurrences", () => {
  // Saturday 12:00 in Bangkok.
  const saturdayNoon = Date.parse("2026-12-19T05:00:00.000Z");
  const { day, minute } = bangkokDayAndMinute(saturdayNoon);
  assert.equal(day, 5);
  assert.equal(minute, 720);
  const saturdaySchedule = {
    daysMask: 1 << 5,
    startMinute: 600,
    endMinute: 900,
  };
  assert.equal(scheduleMatchesAt(saturdaySchedule, saturdayNoon), true);
  assert.equal(
    scheduleMatchesAt({ ...saturdaySchedule, endMinute: 720 }, saturdayNoon),
    false,
  );
  assert.equal(
    scheduleMatchesAt({ ...saturdaySchedule, daysMask: 1 << 0 }, saturdayNoon),
    false,
  );
  // Sunday 00:00 in Bangkok is Saturday 17:00 UTC.
  const sundayMidnight = Date.parse("2026-12-19T17:00:00.000Z");
  assert.deepEqual(bangkokDayAndMinute(sundayMidnight), {
    day: 6,
    minute: 0,
  });

  const next = nextWeeklyOccurrenceMs(saturdayNoon, 1 << 5, 780);
  assert.equal(next, saturdayNoon + HOUR_MS);
  const exact = nextWeeklyOccurrenceMs(saturdayNoon, 1 << 5, 720);
  assert.equal(exact, saturdayNoon + 7 * 24 * HOUR_MS);
  const change = nextScheduleChangeMs(
    [
      { id: "a", daysMask: 1 << 5, startMinute: 780, endMinute: 900 },
      { id: "b", daysMask: 1 << 5, startMinute: 600, endMinute: 780 },
    ],
    saturdayNoon,
  );
  assert.equal(change, saturdayNoon + HOUR_MS);
});

test("regular pricing prorates partial slots and rounds half-up to satang", () => {
  assert.deepEqual(bangkokDayAndMinute(MONDAY_MIDNIGHT), { day: 0, minute: 0 });

  const allDay = buildRegularQuote({
    hourlyPriceSatang: 1_100,
    hours: 3,
    startMs: MONDAY_MIDNIGHT,
    rules: [
      {
        id: "all",
        name: "ลดทั้งวัน",
        revision: 4,
        discountPercent: 40,
        updatedAt: 10,
        daysMask: ALL_DAYS,
        startMinute: 0,
        endMinute: 1_440,
      },
    ],
  });
  assert.equal(allDay.originalTotalSatang, 3_300);
  assert.equal(allDay.discountSatang, 1_320);
  assert.equal(allDay.totalSatang, 1_980);
  assert.deepEqual(
    allDay.pricing.slots.map((slot) => [slot.regularSatang, slot.discountSatang, slot.chargedSatang]),
    [
      [1_100, 440, 660],
      [1_100, 440, 660],
      [1_100, 440, 660],
    ],
  );

  // The first hour is 40% off; the remaining hours stay regular price.
  const firstHourOnly = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 3,
    startMs: MONDAY_MIDNIGHT,
    rules: [
      {
        id: "first-hour",
        name: "ลดชั่วโมงแรก",
        revision: 1,
        discountPercent: 40,
        updatedAt: 1,
        daysMask: 1 << 0,
        startMinute: 0,
        endMinute: 60,
      },
    ],
  });
  assert.deepEqual(
    firstHourOnly.pricing.slots.map((slot) => slot.chargedSatang),
    [600, 1_000, 1_000],
  );
  assert.equal(firstHourOnly.totalSatang, 2_600);

  // 9 covered minutes at 50% of ฿1.00 = 7.5 satang -> rounds half-up to 8.
  const nineMinutes = [
    {
      id: "brief",
      name: "เก้านาที",
      revision: 1,
      discountPercent: 50,
      updatedAt: 1,
      daysMask: 1 << 0,
      startMinute: 0,
      endMinute: 9,
    },
  ];
  const rounded = buildRegularQuote({
    hourlyPriceSatang: 100,
    hours: 1,
    startMs: MONDAY_MIDNIGHT,
    rules: nineMinutes,
  });
  assert.equal(rounded.discountSatang, 8);
  assert.equal(rounded.totalSatang, 92);
});

test("overlapping discounts use the highest percentage and never stack", () => {
  const overlap = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 3,
    startMs: MONDAY_MIDNIGHT,
    rules: [
      {
        id: "base20",
        name: "ลด 20%",
        revision: 1,
        discountPercent: 20,
        updatedAt: 5,
        daysMask: ALL_DAYS,
        startMinute: 0,
        endMinute: 1_440,
      },
      {
        id: "peak40",
        name: "ลด 40% ชั่วโมงแรก",
        revision: 2,
        discountPercent: 40,
        updatedAt: 1,
        daysMask: 1 << 0,
        startMinute: 0,
        endMinute: 60,
      },
    ],
  });
  assert.deepEqual(
    overlap.pricing.slots.map((slot) => slot.chargedSatang),
    [600, 800, 800],
  );
  assert.equal(overlap.discountSatang, 800);
  assert.equal(overlap.totalSatang, 2_200);
  assert.equal(overlap.pricing.slots[0].discounts.length, 1);
  assert.equal(overlap.pricing.slots[0].discounts[0].percent, 40);
});

test("a slot crossing midnight splits between the two weekdays", () => {
  const startMs = MONDAY_MIDNIGHT + 23.5 * HOUR_MS;
  const quote = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 1,
    startMs,
    rules: [
      {
        id: "monday",
        name: "วันจันทร์ลด 40%",
        revision: 1,
        discountPercent: 40,
        updatedAt: 1,
        daysMask: 1 << 0,
        startMinute: 0,
        endMinute: 1_440,
      },
      {
        id: "tuesday",
        name: "วันอังคารลด 10%",
        revision: 1,
        discountPercent: 10,
        updatedAt: 1,
        daysMask: 1 << 1,
        startMinute: 0,
        endMinute: 1_440,
      },
    ],
  });
  assert.equal(quote.pricing.slots[0].discounts.length, 2);
  assert.equal(quote.discountSatang, 250);
  assert.equal(quote.totalSatang, 750);
});

test("pricing fingerprints ignore tiny time drift but change with money terms", () => {
  const rules = [
    {
      id: "all",
      name: "ลดทั้งวัน",
      revision: 1,
      discountPercent: 40,
      updatedAt: 1,
      daysMask: ALL_DAYS,
      startMinute: 0,
      endMinute: 1_440,
    },
  ];
  const first = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 2,
    startMs: MONDAY_MIDNIGHT,
    rules,
  });
  const drifted = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 2,
    startMs: MONDAY_MIDNIGHT + 3_500,
    rules,
  });
  assert.equal(first.pricingFingerprint, drifted.pricingFingerprint);
  const changed = buildRegularQuote({
    hourlyPriceSatang: 1_000,
    hours: 2,
    startMs: MONDAY_MIDNIGHT,
    rules: [{ ...rules[0], discountPercent: 50 }],
  });
  assert.notEqual(first.pricingFingerprint, changed.pricingFingerprint);
});

test("promotion input parsing rejects invalid schedules, percentages and machine scopes", () => {
  const parsed = parseRentalDiscountInput(
    discountInput({
      name: "  โปรเช้า  ",
      allMachines: false,
      machineIds: ["pc-1", "pc-1", "pc-2"],
    }),
  );
  assert.equal(parsed.name, "โปรเช้า");
  assert.deepEqual(parsed.machineIds, ["pc-1", "pc-2"]);
  assert.deepEqual(
    parseRentalDiscountInput(discountInput({ machineIds: ["ignored"] })).machineIds,
    [],
  );
  for (const invalid of [
    discountInput({ daysMask: 0 }),
    discountInput({ daysMask: 128 }),
    discountInput({ startMinute: 900, endMinute: 900 }),
    discountInput({ startMinute: 0, endMinute: 1_441 }),
    discountInput({ discountPercent: 0 }),
    discountInput({ discountPercent: 100 }),
    discountInput({ allMachines: false, machineIds: [] }),
    discountInput({ name: "   " }),
    discountInput({ enabled: "yes" }),
    { ...discountInput(), extra: true },
  ]) {
    assert.throws(() => parseRentalDiscountInput(invalid));
  }
  assert.equal(parseEnabledBody({ enabled: false }), false);
  assert.throws(() => parseEnabledBody({ enabled: false, extra: 1 }));

  const packageParsed = parseRentalPackageInput(
    packageInput({ name: "  แพ็กเกจ  ", refundPolicy: "none" }),
  );
  assert.equal(packageParsed.name, "แพ็กเกจ");
  assert.equal(packageParsed.refundPolicy, "none");
  for (const invalid of [
    packageInput({ hours: 0 }),
    packageInput({ hours: 25 }),
    packageInput({ hours: 1.5 }),
    packageInput({ priceSatang: 0 }),
    packageInput({ priceSatang: 1_050 }),
    packageInput({ refundPolicy: "sometimes" }),
    packageInput({ displayOrder: -1 }),
    packageInput({ daysMask: 0 }),
    packageInput({ startMinute: 600, endMinute: 600 }),
  ]) {
    assert.throws(() => parseRentalPackageInput(invalid));
  }
});

test("discount CRUD bumps revisions, replaces machine links and deletes cleanly", () => {
  const db = fixture();
  try {
    const created = createDiscountRule(
      db,
      discountInput({ allMachines: false, machineIds: ["pc-1"] }),
      "admin-1",
      100,
    );
    assert.equal(created.revision, 1);
    assert.equal(created.enabled, true);
    assert.deepEqual(created.machineIds, ["pc-1"]);

    const updated = updateDiscountRule(
      db,
      created.id,
      discountInput({ name: "แก้ไข", discountPercent: 30, enabled: false }),
      "admin-2",
      200,
    );
    assert.equal(updated.revision, 2);
    assert.equal(updated.discountPercent, 30);
    assert.equal(updated.enabled, false);
    assert.deepEqual(updated.machineIds, []);
    assert.equal(updated.allMachines, true);

    const enabled = setDiscountEnabled(db, created.id, true, "admin-2", 300);
    assert.equal(enabled.revision, 3);
    assert.equal(enabled.enabled, true);
    assert.equal(listDiscountRulesForMachine(db, "pc-1")[0].id, created.id);

    assert.deepEqual(deleteDiscountRule(db, created.id), { deleted: true });
    assert.equal(db.prepare("SELECT count(*) AS count FROM rental_discounts").get().count, 0);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM rental_discount_machines").get().count,
      0,
    );
    assert.throws(() => deleteDiscountRule(db, created.id));
  } finally {
    db.close();
  }
});

test("package CRUD and resolution enforce schedule, machine scope and revision", () => {
  const db = fixture();
  try {
    const created = createPackageRule(
      db,
      packageInput({ allMachines: false, machineIds: ["pc-1"] }),
      "admin-1",
      100,
    );
    assert.equal(created.revision, 1);
    assert.equal(
      resolvePackageSelection(db, {
        packageId: created.id,
        packageRevision: 1,
        machineId: "pc-1",
        nowMs: MONDAY_MIDNIGHT,
      }).ok,
      true,
    );
    const wrongMachine = resolvePackageSelection(db, {
      packageId: created.id,
      packageRevision: 1,
      machineId: "pc-2",
      nowMs: MONDAY_MIDNIGHT,
    });
    assert.deepEqual(wrongMachine, { ok: false, code: "package-unavailable" });

    const updated = updatePackageRule(
      db,
      created.id,
      packageInput({
        allMachines: false,
        machineIds: ["pc-1"],
        priceSatang: 21_900,
      }),
      "admin-1",
      200,
    );
    assert.equal(updated.revision, 2);
    const stale = resolvePackageSelection(db, {
      packageId: created.id,
      packageRevision: 1,
      machineId: "pc-1",
      nowMs: MONDAY_MIDNIGHT,
    });
    assert.deepEqual(stale, { ok: false, code: "package-changed" });
    const outsideWindow = resolvePackageSelection(db, {
      packageId: created.id,
      packageRevision: 2,
      machineId: "pc-1",
      nowMs: MONDAY_MIDNIGHT + HOUR_MS,
    });
    assert.deepEqual(outsideWindow, { ok: false, code: "package-unavailable" });

    // Public list includes only currently applicable rules, sorted for offers.
    const second = createPackageRule(
      db,
      packageInput({
        name: "แพ็กเกจลำดับแรก",
        priceSatang: 9_900,
        displayOrder: -0,
      }),
      "admin-1",
      300,
    );
    const first = createPackageRule(
      db,
      packageInput({ name: "ลำดับก่อน", displayOrder: 0 }),
      "admin-1",
      400,
    );
    const publicList = getPublicRentalPromotions(db, MONDAY_MIDNIGHT);
    assert.equal(publicList.packages[0].name, "ลำดับก่อน");
    assert.equal(publicList.packages.some((item) => item.id === second.id), true);
    assert.equal(publicList.packages.some((item) => item.id === first.id), true);
    assert.equal(publicList.refreshAtUtc, new Date(MONDAY_MIDNIGHT + HOUR_MS).toISOString());
    assert.equal("createdBy" in publicList.packages[0], false);
    assert.equal(getPublicRentalPromotions(db, MONDAY_MIDNIGHT + 2 * HOUR_MS).packages.length, 0);
  } finally {
    db.close();
  }
});

test("discounted regular bookings charge slot amounts and refund those exact slots", () => {
  const db = fixture();
  try {
    createDiscountRule(db, discountInput(), "admin-1", MONDAY_MIDNIGHT);
    const quote = buildRegularQuote({
      hourlyPriceSatang: 1_000,
      hours: 3,
      startMs: MONDAY_MIDNIGHT,
      rules: pricedRules(db, "pc-1"),
    });
    assert.deepEqual(quote.pricing.slots.map((slot) => slot.chargedSatang), [600, 1_000, 1_000]);
    const requestId = crypto.randomUUID();
    const charged = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: { kind: "regular", hours: 3 },
      pricingFingerprint: quote.pricingFingerprint,
      requestId,
      now: MONDAY_MIDNIGHT,
    });
    assert.equal(charged.payment.amountSatang, 2_600);
    assert.equal(charged.payment.discountSatang, 400);
    assert.equal(charged.payment.pricingMode, "regular");
    assert.equal(balance(db), 397_400);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM rental_payment_slots").get().count,
      3,
    );
    const confirmed = confirmRentalPayment(db, charged.payment.id, MONDAY_MIDNIGHT);
    assert.equal(confirmed.status, "confirmed");

    const startsAt = MONDAY_MIDNIGHT + 10 * 60_000;
    const settled = settleRentalRefunds(
      db,
      [leaseSnapshot(charged.payment.id, startsAt, startsAt + 1.5 * HOUR_MS)],
      { now: startsAt + 2 * HOUR_MS },
    );
    // Hour 1 (฿6) is consumed, hour 2 (฿10) is half unused, hour 3 (฿10) unused.
    assert.equal(settled.refundedSatang, 1_500);
    assert.equal(balance(db), 398_900);
    const stored = getRentalPayment(db, charged.payment.id);
    assert.equal(stored.refundedSatang, 1_500);
    assert.match(stored.refundNote, /เวลาที่ไม่ได้ใช้/);

    const again = settleRentalRefunds(
      db,
      [leaseSnapshot(charged.payment.id, startsAt, startsAt + 1.5 * HOUR_MS)],
      { now: startsAt + 3 * HOUR_MS },
    );
    assert.equal(again.refundedSatang, 0);
    assert.equal(balance(db), 398_900);

    // Same request id after the promo window ends returns the original payment.
    const repeated = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: { kind: "regular", hours: 3 },
      pricingFingerprint: quote.pricingFingerprint,
      requestId,
      now: MONDAY_MIDNIGHT + 2 * HOUR_MS,
    });
    assert.equal(repeated.repeated, true);
    assert.equal(repeated.payment.id, charged.payment.id);
    assert.equal(balance(db), 398_900);
  } finally {
    db.close();
  }
});

test("a changed discount quote is rejected before charging", () => {
  const db = fixture();
  try {
    const rule = createDiscountRule(db, discountInput(), "admin-1", 100);
    const quote = buildRegularQuote({
      hourlyPriceSatang: 1_000,
      hours: 1,
      startMs: MONDAY_MIDNIGHT,
      rules: pricedRules(db, "pc-1"),
    });
    updateDiscountRule(
      db,
      rule.id,
      discountInput({ discountPercent: 50 }),
      "admin-1",
      200,
    );
    assert.throws(
      () =>
        chargeRental(db, {
          userId: "renter",
          machineId: "pc-1",
          machineName: "PC ONE",
          hourlyPriceSatang: 1_000,
          selection: { kind: "regular", hours: 1 },
          pricingFingerprint: quote.pricingFingerprint,
          requestId: crypto.randomUUID(),
          now: MONDAY_MIDNIGHT,
        }),
      (error) => error.code === "quote-changed" && error.status === 409,
    );
    assert.equal(balance(db), 400_000);
    assert.equal(db.prepare("SELECT count(*) AS count FROM rental_payments").get().count, 0);
  } finally {
    db.close();
  }
});

test("refundable packages prorate the package price and extensions separately", () => {
  const db = fixture();
  try {
    const pkg = createPackageRule(db, packageInput(), "admin-1", 100);
    const quote = resolvePackageQuote(db, pkg.id, "pc-1", MONDAY_MIDNIGHT);
    const charged = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: {
        kind: "package",
        packageId: pkg.id,
        packageRevision: pkg.revision,
      },
      pricingFingerprint: quote.pricingFingerprint,
      requestId: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    const payment = confirmRentalPayment(db, charged.payment.id, MONDAY_MIDNIGHT);
    assert.equal(payment.amountSatang, 19_900);
    assert.equal(payment.pricingMode, "package");
    assert.equal(payment.durationSeconds, 18_000);
    assert.equal(payment.packageRefundPolicy, "prorated");
    assert.equal(payment.discountSatang, 0);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM rental_payment_slots").get().count,
      0,
    );
    assert.equal(balance(db), 380_100);

    const extension = chargeRentalExtension(db, {
      userId: "renter",
      paymentId: payment.id,
      hours: 1,
      requestKey: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    assert.equal(extension.payment.extensionSatang, 1_000);
    assert.equal(balance(db), 379_100);

    const startsAt = MONDAY_MIDNIGHT + 5 * 60_000;
    const settled = settleRentalRefunds(
      db,
      [leaseSnapshot(payment.id, startsAt, startsAt + HOUR_MS)],
      { now: startsAt + 2 * HOUR_MS },
    );
    // Package: 4/5 unused of ฿199 = ฿159.20; extension: unused 1h = ฿10.
    assert.equal(settled.refundedSatang, 16_920);
    assert.equal(balance(db), 396_020);
  } finally {
    db.close();
  }
});

test("non-refundable packages keep the base after start but still refund unused extensions", () => {
  const db = fixture();
  try {
    const pkg = createPackageRule(
      db,
      packageInput({ refundPolicy: "none" }),
      "admin-1",
      100,
    );
    const quote = resolvePackageQuote(db, pkg.id, "pc-1", MONDAY_MIDNIGHT);
    const charged = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: {
        kind: "package",
        packageId: pkg.id,
        packageRevision: pkg.revision,
      },
      pricingFingerprint: quote.pricingFingerprint,
      requestId: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    confirmRentalPayment(db, charged.payment.id, MONDAY_MIDNIGHT);
    chargeRentalExtension(db, {
      userId: "renter",
      paymentId: charged.payment.id,
      hours: 1,
      requestKey: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    const startsAt = MONDAY_MIDNIGHT + 5 * 60_000;
    const settled = settleRentalRefunds(
      db,
      [leaseSnapshot(charged.payment.id, startsAt, startsAt + HOUR_MS)],
      { now: startsAt + HOUR_MS },
    );
    // Package base: 0 under the policy. Extension: full unused ฿10.
    assert.equal(settled.refundedSatang, 1_000);
    const stored = getRentalPayment(db, charged.payment.id);
    assert.equal(stored.refundedSatang, 1_000);
    assert.match(stored.refundNote, /ไม่คืนค่าแพ็กเกจ/);

    // A never-started lease ignores the no-refund policy and returns everything.
    const secondPkg = createPackageRule(
      db,
      packageInput({ name: "ไม่คืน 2", refundPolicy: "none" }),
      "admin-1",
      200,
    );
    const secondQuote = resolvePackageQuote(db, secondPkg.id, "pc-1", MONDAY_MIDNIGHT);
    const second = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: {
        kind: "package",
        packageId: secondPkg.id,
        packageRevision: secondPkg.revision,
      },
      pricingFingerprint: secondQuote.pricingFingerprint,
      requestId: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    confirmRentalPayment(db, second.payment.id, MONDAY_MIDNIGHT);
    const failed = settleRentalRefunds(
      db,
      [{ id: second.payment.id, paymentId: second.payment.id, state: "failed", startsAtUtc: null, endedAtUtc: new Date().toISOString() }],
      { now: Date.now() },
    );
    assert.equal(failed.refundedSatang, 19_900);
    assert.match(getRentalPayment(db, second.payment.id).refundNote, /คืนเต็มจำนวน/);
  } finally {
    db.close();
  }
});

test("package idempotency survives its window closing; revision and disabled checks reject new charges", () => {
  const db = fixture();
  try {
    const pkg = createPackageRule(db, packageInput(), "admin-1", 100);
    const quote = resolvePackageQuote(db, pkg.id, "pc-1", MONDAY_MIDNIGHT + 30 * 60_000);
    const requestId = crypto.randomUUID();
    const input = {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: {
        kind: "package",
        packageId: pkg.id,
        packageRevision: pkg.revision,
      },
      pricingFingerprint: quote.pricingFingerprint,
      requestId,
    };
    const first = chargeRental(db, {
      ...input,
      now: MONDAY_MIDNIGHT + 30 * 60_000,
    });
    assert.equal(balance(db), 380_100);

    const repeated = chargeRental(db, {
      ...input,
      now: MONDAY_MIDNIGHT + 2 * HOUR_MS,
    });
    assert.equal(repeated.repeated, true);
    assert.equal(repeated.payment.id, first.payment.id);
    assert.equal(balance(db), 380_100);

    updatePackageRule(
      db,
      pkg.id,
      packageInput({ priceSatang: 21_900 }),
      "admin-1",
      200,
    );
    assert.throws(
      () =>
        chargeRental(db, {
          ...input,
          requestId: crypto.randomUUID(),
          now: MONDAY_MIDNIGHT + 30 * 60_000,
        }),
      (error) => error.code === "package-changed" && error.status === 409,
    );
    assert.equal(balance(db), 380_100);

    const newQuote = resolvePackageQuote(
      db,
      pkg.id,
      "pc-1",
      MONDAY_MIDNIGHT + 30 * 60_000,
      2,
    );
    assert.throws(
      () =>
        chargeRental(db, {
          ...input,
          selection: {
            kind: "package",
            packageId: pkg.id,
            packageRevision: 2,
          },
          pricingFingerprint: newQuote.pricingFingerprint,
          requestId: crypto.randomUUID(),
          now: MONDAY_MIDNIGHT + 2 * HOUR_MS,
        }),
      (error) => error.code === "package-unavailable" && error.status === 409,
    );
    assert.equal(balance(db), 380_100);
  } finally {
    db.close();
  }
});

test("existing rental_payments tables are upgraded additively without changing old rows", () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE rental_payments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        machine_name TEXT NOT NULL,
        hourly_price_satang INTEGER NOT NULL,
        duration_seconds INTEGER NOT NULL,
        amount_satang INTEGER NOT NULL,
        extension_seconds INTEGER NOT NULL DEFAULT 0,
        extension_satang INTEGER NOT NULL DEFAULT 0,
        refunded_satang INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        reject_reason TEXT,
        refunded_at INTEGER,
        refund_note TEXT,
        settled_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO rental_payments(
        id,user_id,machine_id,machine_name,hourly_price_satang,duration_seconds,
        amount_satang,status,created_at,updated_at
      ) VALUES('legacy-payment','renter','pc-1','PC ONE',1000,3600,1000,'completed',1,1);
    `);
    ensureRentalSchema(db);
    const columns = new Set(
      db.prepare("PRAGMA table_info(rental_payments)").all().map((column) => column.name),
    );
    for (const name of [
      "pricing_mode",
      "discount_satang",
      "package_id",
      "package_name",
      "package_revision",
      "package_refund_policy",
    ]) {
      assert.equal(columns.has(name), true, `missing ${name}`);
    }
    const row = db
      .prepare(
        "SELECT pricing_mode, discount_satang, package_id, package_refund_policy FROM rental_payments WHERE id='legacy-payment'",
      )
      .get();
    assert.deepEqual(row, {
      pricing_mode: "regular",
      discount_satang: 0,
      package_id: null,
      package_refund_policy: null,
    });
    // Re-running is idempotent.
    ensureRentalSchema(db);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM rental_packages").get().count,
      0,
    );
  } finally {
    db.close();
  }
});

test("rejected pending package charges refund the full package price", () => {
  const db = fixture();
  try {
    const pkg = createPackageRule(db, packageInput({ refundPolicy: "none" }), "admin-1", 100);
    const quote = resolvePackageQuote(db, pkg.id, "pc-1", MONDAY_MIDNIGHT);
    const charged = chargeRental(db, {
      userId: "renter",
      machineId: "pc-1",
      machineName: "PC ONE",
      hourlyPriceSatang: 1_000,
      selection: {
        kind: "package",
        packageId: pkg.id,
        packageRevision: pkg.revision,
      },
      pricingFingerprint: quote.pricingFingerprint,
      requestId: crypto.randomUUID(),
      now: MONDAY_MIDNIGHT,
    });
    assert.equal(balance(db), 380_100);
    const rejected = rejectAndRefundRentalPayment(
      db,
      charged.payment.id,
      "เครื่องไม่พร้อม",
      MONDAY_MIDNIGHT,
    );
    assert.equal(rejected.refundedSatang, 19_900);
    assert.equal(balance(db), 400_000);
  } finally {
    db.close();
  }
});
