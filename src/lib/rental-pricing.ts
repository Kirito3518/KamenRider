import { createHash } from "node:crypto";
import {
  HOUR_MS,
  nextScheduleChangeMs,
  scheduleMatchesAt,
  type WeeklySchedule,
} from "@/lib/rental-promotion-schedule";
import type {
  RentalPackagePricing,
  RentalPackageRule,
  RentalPriceQuote,
  RentalPricingDiscount,
  RentalPricingSlot,
  RentalRegularPricing,
  RentalRefundPolicy,
} from "@/lib/rental-promotion-types";

/**
 * Authoritative rental pricing. All money is integer satang and all percentage
 * math is rational BigInt arithmetic rounded half-up once per hourly slot.
 */

export type PricedDiscountRule = WeeklySchedule & {
  id: string;
  name: string;
  revision: number;
  discountPercent: number;
  updatedAt: number;
};

type PricingSegment = {
  startMs: number;
  endMs: number;
  rule: PricedDiscountRule | null;
};

const DISCOUNT_DENOMINATOR = BigInt(100 * HOUR_MS);
const TWO = BigInt(2);

function roundHalfUp(numerator: bigint, denominator: bigint) {
  if (numerator <= BigInt(0)) return 0;
  return Number((numerator * TWO + denominator) / (denominator * TWO));
}

function compareRules(left: PricedDiscountRule, right: PricedDiscountRule) {
  return (
    right.discountPercent - left.discountPercent ||
    right.updatedAt - left.updatedAt ||
    left.id.localeCompare(right.id)
  );
}

function buildSegments(
  startMs: number,
  endMs: number,
  rules: PricedDiscountRule[],
): PricingSegment[] {
  if (rules.length === 0) return [{ startMs, endMs, rule: null }];
  const segments: PricingSegment[] = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const rule =
      rules
        .filter((candidate) => scheduleMatchesAt(candidate, cursor))
        .sort(compareRules)[0] ?? null;
    const boundary =
      nextScheduleChangeMs(rules, cursor) ?? Number.POSITIVE_INFINITY;
    const segmentEnd = Math.min(endMs, boundary > cursor ? boundary : endMs);
    segments.push({ startMs: cursor, endMs: segmentEnd, rule });
    cursor = segmentEnd;
  }
  return segments;
}

function discountFingerprint(discount: {
  promotionId: string;
  promotionRevision: number;
  percent: number;
}) {
  return `${discount.promotionId}:${discount.promotionRevision}:${discount.percent}`;
}

function regularQuoteFingerprint(
  hourlyPriceSatang: number,
  hours: number,
  pricing: RentalRegularPricing,
  discountSatang: number,
  totalSatang: number,
) {
  const payload = {
    kind: "regular",
    hourlyPriceSatang,
    hours,
    originalTotalSatang: hourlyPriceSatang * hours,
    discountSatang,
    totalSatang,
    slots: pricing.slots.map((slot) => ({
      slotIndex: slot.slotIndex,
      regularSatang: slot.regularSatang,
      discountSatang: slot.discountSatang,
      chargedSatang: slot.chargedSatang,
      discounts: [
        ...new Set(
          slot.discounts.map((discount) => discountFingerprint(discount)),
        ),
      ].sort(),
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function packageQuoteFingerprint(
  packageId: string,
  packageRevision: number,
  pricing: RentalPackagePricing,
) {
  const payload = {
    kind: "package",
    packageId,
    packageRevision,
    name: pricing.name,
    hours: pricing.hours,
    priceSatang: pricing.priceSatang,
    refundPolicy: pricing.refundPolicy,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/**
 * Prices a regular hourly rental starting at `startMs`.
 *
 * The rental is split into one-hour slots. Inside each slot, schedule windows
 * may cover only part of the hour; the highest applicable percentage wins at
 * every instant and the discount is prorated by covered milliseconds, rounded
 * half-up to satang once for the whole slot.
 */
export function buildRegularQuote(input: {
  hourlyPriceSatang: number;
  hours: number;
  startMs: number;
  rules: PricedDiscountRule[];
}): RentalPriceQuote {
  const { hourlyPriceSatang, hours, startMs } = input;
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 24)
    throw new RangeError("Rental hours must be an integer from 1 to 24");
  if (!Number.isSafeInteger(hourlyPriceSatang) || hourlyPriceSatang <= 0)
    throw new RangeError("Hourly price must be a positive integer");

  const rentalEndMs = startMs + hours * HOUR_MS;
  const segments = buildSegments(startMs, rentalEndMs, input.rules);
  const slots: RentalPricingSlot[] = [];

  for (let slotIndex = 0; slotIndex < hours; slotIndex += 1) {
    const slotStartMs = startMs + slotIndex * HOUR_MS;
    const slotEndMs = slotStartMs + HOUR_MS;
    let rawDiscountNumerator = BigInt(0);
    const discounts: RentalPricingDiscount[] = [];

    for (const segment of segments) {
      const overlapStart = Math.max(segment.startMs, slotStartMs);
      const overlapEnd = Math.min(segment.endMs, slotEndMs);
      if (overlapEnd <= overlapStart || !segment.rule) continue;
      rawDiscountNumerator +=
        BigInt(hourlyPriceSatang) *
        BigInt(segment.rule.discountPercent) *
        BigInt(overlapEnd - overlapStart);
      discounts.push({
        promotionId: segment.rule.id,
        promotionName: segment.rule.name,
        promotionRevision: segment.rule.revision,
        percent: segment.rule.discountPercent,
        startsAtUtc: new Date(overlapStart).toISOString(),
        endsAtUtc: new Date(overlapEnd).toISOString(),
      });
    }

    const discountSatang = Math.min(
      hourlyPriceSatang,
      roundHalfUp(rawDiscountNumerator, DISCOUNT_DENOMINATOR),
    );
    slots.push({
      slotIndex,
      startsAtUtc: new Date(slotStartMs).toISOString(),
      endsAtUtc: new Date(slotEndMs).toISOString(),
      regularSatang: hourlyPriceSatang,
      discountSatang,
      chargedSatang: hourlyPriceSatang - discountSatang,
      discounts,
    });
  }

  const pricing: RentalRegularPricing = { kind: "regular", hours, slots };
  const discountSatang = slots.reduce(
    (total, slot) => total + slot.discountSatang,
    0,
  );
  const totalSatang = slots.reduce((total, slot) => total + slot.chargedSatang, 0);
  return {
    pricing,
    originalTotalSatang: hourlyPriceSatang * hours,
    discountSatang,
    totalSatang,
    pricingFingerprint: regularQuoteFingerprint(
      hourlyPriceSatang,
      hours,
      pricing,
      discountSatang,
      totalSatang,
    ),
    serverTimeUtc: new Date(startMs).toISOString(),
  };
}

export function buildPackageQuote(input: {
  pkg: Pick<
    RentalPackageRule,
    | "id"
    | "name"
    | "hours"
    | "priceSatang"
    | "refundPolicy"
    | "revision"
  >;
  nowMs: number;
}): RentalPriceQuote {
  const { pkg } = input;
  const pricing: RentalPackagePricing = {
    kind: "package",
    packageId: pkg.id,
    packageRevision: pkg.revision,
    name: pkg.name,
    hours: pkg.hours,
    priceSatang: pkg.priceSatang,
    refundPolicy: pkg.refundPolicy as RentalRefundPolicy,
  };
  return {
    pricing,
    originalTotalSatang: pkg.priceSatang,
    discountSatang: 0,
    totalSatang: pkg.priceSatang,
    pricingFingerprint: packageQuoteFingerprint(
      pkg.id,
      pkg.revision,
      pricing,
    ),
    serverTimeUtc: new Date(input.nowMs).toISOString(),
  };
}

/** A package quote intentionally excludes time-of-day, so a quote stays valid
 * while the purchase window remains open. */
export function packageScheduleSatisfied(
  pkg: Pick<RentalPackageRule, "daysMask" | "startMinute" | "endMinute">,
  nowMs: number,
) {
  return scheduleMatchesAt(pkg, nowMs);
}
