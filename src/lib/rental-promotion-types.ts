/**
 * Client-safe contracts and labels for rental promotions.
 *
 * There are two independent promotion families:
 * - hourly discounts: a percentage off regular hourly time for a weekly window
 * - packages: a fixed price for a fixed block of hours, bought in a weekly window
 *
 * Keep this module free of database, Node, or Next.js server imports.
 */

export const RENTAL_MINUTES_PER_DAY = 1_440;
export const RENTAL_MAX_HOURS = 24;

export const RENTAL_DAY_OPTIONS = [
  { value: 1, label: "จ", full: "จันทร์" },
  { value: 2, label: "อ", full: "อังคาร" },
  { value: 4, label: "พ", full: "พุธ" },
  { value: 8, label: "พฤ", full: "พฤหัสบดี" },
  { value: 16, label: "ศ", full: "ศุกร์" },
  { value: 32, label: "ส", full: "เสาร์" },
  { value: 64, label: "อา", full: "อาทิตย์" },
] as const;

export const RENTAL_DAY_PRESETS = [
  { label: "ทุกวัน", mask: 127 },
  { label: "จ.–ศ.", mask: 31 },
  { label: "ส.–อา.", mask: 96 },
] as const;

export const RENTAL_TIME_PRESETS = [
  { label: "ทั้งวัน", startMinute: 0, endMinute: 1_440 },
  { label: "เช้า 06–12", startMinute: 360, endMinute: 720 },
  { label: "กลางวัน 08–20", startMinute: 480, endMinute: 1_200 },
  { label: "บ่าย 12–18", startMinute: 720, endMinute: 1_080 },
  { label: "เย็น 18–24", startMinute: 1_080, endMinute: 1_440 },
  { label: "ดึก 00–06", startMinute: 0, endMinute: 360 },
  { label: "ดึก 20–24", startMinute: 1_200, endMinute: 1_440 },
] as const;

export const RENTAL_DISCOUNT_PERCENT_PRESETS = [10, 20, 30, 40, 50] as const;

export const RENTAL_DISCOUNT_TEMPLATES = [
  {
    label: "วันธรรมดา 06:00–15:00 ลด 40%",
    name: "วันธรรมดา 06:00–15:00",
    daysMask: 31,
    startMinute: 360,
    endMinute: 900,
    discountPercent: 40,
  },
  {
    label: "วันธรรมดา 06:00–12:00 ลด 30%",
    name: "วันธรรมดา 06:00–12:00",
    daysMask: 31,
    startMinute: 360,
    endMinute: 720,
    discountPercent: 30,
  },
  {
    label: "ดึกทุกวัน 00:00–06:00 ลด 40%",
    name: "ดึกทุกวัน 00:00–06:00",
    daysMask: 127,
    startMinute: 0,
    endMinute: 360,
    discountPercent: 40,
  },
  {
    label: "สุดสัปดาห์ทั้งวัน ลด 20%",
    name: "สุดสัปดาห์ทั้งวัน",
    daysMask: 96,
    startMinute: 0,
    endMinute: 1_440,
    discountPercent: 20,
  },
] as const;

export const RENTAL_PACKAGE_TEMPLATES = [
  {
    label: "ราคาเหมา 24 ชม.",
    name: "ราคาเหมา 24 ชม.",
    hours: 24,
    daysMask: 127,
    startMinute: 0,
    endMinute: 1_440,
  },
  {
    label: "ราคาเหมา 12 ชม.",
    name: "ราคาเหมา 12 ชม.",
    hours: 12,
    daysMask: 127,
    startMinute: 0,
    endMinute: 1_440,
  },
  {
    label: "ราคาเหมา 10 ชม. 20:00–24:00",
    name: "ราคาเหมา 10 ชม. 20:00–24:00",
    hours: 10,
    daysMask: 127,
    startMinute: 1_200,
    endMinute: 1_440,
  },
] as const;

export type RentalDiscountRule = {
  id: string;
  name: string;
  daysMask: number;
  startMinute: number;
  endMinute: number;
  discountPercent: number;
  allMachines: boolean;
  machineIds: string[];
  enabled: boolean;
  revision: number;
  createdAt: number;
  updatedAt: number;
};

export type RentalPackageRule = {
  id: string;
  name: string;
  hours: number;
  priceSatang: number;
  refundPolicy: RentalRefundPolicy;
  daysMask: number;
  startMinute: number;
  endMinute: number;
  allMachines: boolean;
  machineIds: string[];
  displayOrder: number;
  enabled: boolean;
  revision: number;
  createdAt: number;
  updatedAt: number;
};

export type RentalDiscountInput = {
  name: string;
  daysMask: number;
  startMinute: number;
  endMinute: number;
  discountPercent: number;
  allMachines: boolean;
  machineIds: string[];
  enabled: boolean;
};

export type RentalPackageInput = {
  name: string;
  hours: number;
  priceSatang: number;
  refundPolicy: RentalRefundPolicy;
  daysMask: number;
  startMinute: number;
  endMinute: number;
  allMachines: boolean;
  machineIds: string[];
  displayOrder: number;
  enabled: boolean;
};

export type RentalRefundPolicy = "prorated" | "none";

export const rentalRefundPolicyLabels: Record<RentalRefundPolicy, string> = {
  prorated: "คืนตามเวลาที่เหลือ",
  none: "ไม่คืนเมื่อเริ่มใช้งาน",
};

export type PublicRentalDiscount = Omit<
  RentalDiscountRule,
  "createdAt" | "updatedAt"
>;

export type PublicRentalPackage = Omit<
  RentalPackageRule,
  "createdAt" | "updatedAt"
>;

export type RentalPromotionsResponse = {
  discounts: PublicRentalDiscount[];
  packages: PublicRentalPackage[];
  serverTimeUtc: string;
  /** The next weekly schedule boundary, or null when no rules are enabled. */
  refreshAtUtc: string | null;
};

export type RentalPricingSelection =
  | { kind: "regular"; hours: number }
  | { kind: "package"; packageId: string; packageRevision: number };

export type RentalPricingDiscount = {
  promotionId: string;
  promotionName: string;
  promotionRevision: number;
  percent: number;
  startsAtUtc: string;
  endsAtUtc: string;
};

export type RentalPricingSlot = {
  slotIndex: number;
  startsAtUtc: string;
  endsAtUtc: string;
  regularSatang: number;
  discountSatang: number;
  chargedSatang: number;
  discounts: RentalPricingDiscount[];
};

export type RentalRegularPricing = {
  kind: "regular";
  hours: number;
  slots: RentalPricingSlot[];
};

export type RentalPackagePricing = {
  kind: "package";
  packageId: string;
  packageRevision: number;
  name: string;
  hours: number;
  priceSatang: number;
  refundPolicy: RentalRefundPolicy;
};

export type RentalPriceQuote = {
  pricing: RentalRegularPricing | RentalPackagePricing;
  originalTotalSatang: number;
  discountSatang: number;
  totalSatang: number;
  pricingFingerprint: string;
  serverTimeUtc: string;
};

export type RentalPromotionAdminResponse = {
  discounts: RentalDiscountRule[];
  packages: RentalPackageRule[];
};

export function daysMaskToValues(mask: number) {
  return RENTAL_DAY_OPTIONS.filter((option) => (mask & option.value) !== 0).map(
    (option) => option.value,
  );
}

export function daysMaskHas(mask: number, day: number) {
  return (mask & day) !== 0;
}

export function toggleDay(mask: number, day: number) {
  return mask ^ day;
}

export function formatBangkokMinute(minute: number) {
  const clamped = Math.min(
    RENTAL_MINUTES_PER_DAY,
    Math.max(0, Math.trunc(minute)),
  );
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Formats an ISO instant as Bangkok HH:mm for hourly quote slots. */
export function formatBangkokClock(iso: string) {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  const local = new Date(parsed + 7 * 60 * 60 * 1_000);
  return `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
}

export function formatDaysMask(mask: number) {
  const all = RENTAL_DAY_PRESETS[0].mask;
  if (mask === all) return "ทุกวัน";
  const weekdays = RENTAL_DAY_PRESETS[1].mask;
  if (mask === weekdays) return "จ.–ศ.";
  const weekend = RENTAL_DAY_PRESETS[2].mask;
  if (mask === weekend) return "ส.–อา.";
  return RENTAL_DAY_OPTIONS.filter((option) => (mask & option.value) !== 0)
    .map((option) => option.label)
    .join(" ");
}

export function formatWeeklyWindow(
  daysMask: number,
  startMinute: number,
  endMinute: number,
) {
  return `${formatDaysMask(daysMask)} · ${formatBangkokMinute(startMinute)}–${formatBangkokMinute(endMinute)}`;
}

/** Effective hourly price of a package, rounded half-up to satang for display. */
export function packageHourlyPriceSatang(priceSatang: number, hours: number) {
  if (!Number.isSafeInteger(priceSatang) || hours <= 0) return 0;
  return Math.round(priceSatang / hours);
}

/**
 * Strictly parses the two pricing selection shapes accepted by quote and
 * checkout endpoints. Returns null for malformed input; callers decide how to
 * surface the error.
 */
export function parseRentalPricingSelection(
  value: unknown,
): RentalPricingSelection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (record.kind === "regular") {
    if (
      keys.length !== 2 ||
      !keys.includes("kind") ||
      !keys.includes("hours") ||
      !Number.isSafeInteger(record.hours) ||
      (record.hours as number) < 1 ||
      (record.hours as number) > RENTAL_MAX_HOURS
    )
      return null;
    return { kind: "regular", hours: record.hours as number };
  }
  if (record.kind === "package") {
    if (
      keys.length !== 3 ||
      !keys.includes("kind") ||
      !keys.includes("packageId") ||
      !keys.includes("packageRevision") ||
      typeof record.packageId !== "string" ||
      !record.packageId.trim() ||
      record.packageId.length > 128 ||
      !Number.isSafeInteger(record.packageRevision) ||
      (record.packageRevision as number) < 1
    )
      return null;
    return {
      kind: "package",
      packageId: record.packageId,
      packageRevision: record.packageRevision as number,
    };
  }
  return null;
}
