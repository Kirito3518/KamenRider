import type {
  PublicRentalDiscount,
  PublicRentalPackage,
  RentalPriceQuote,
  RentalPricingSelection,
  RentalPromotionsResponse,
} from "@/lib/rental-promotion-types";

export class RentalClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RentalClientError";
    this.status = status;
    this.code = code;
  }
}

async function parseJson(response: Response) {
  return (await response.json().catch(() => null)) as Record<string, unknown> | null;
}

async function errorFromResponse(response: Response) {
  const payload = await parseJson(response);
  return new RentalClientError(
    response.status,
    typeof payload?.code === "string" ? payload.code : "request-failed",
    typeof payload?.error === "string"
      ? payload.error
      : "ดำเนินการไม่สำเร็จ กรุณาลองใหม่",
  );
}

export async function fetchPublicRentalPromotions(signal?: AbortSignal) {
  try {
    const response = await fetch("/api/rentals/promotions", {
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as RentalPromotionsResponse;
  } catch (error) {
    if (error instanceof RentalClientError) throw error;
    throw new RentalClientError(
      0,
      "network-error",
      "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่",
    );
  }
}

export async function fetchRentalQuote(
  machineId: string,
  pricing: RentalPricingSelection,
  signal?: AbortSignal,
) {
  try {
    const response = await fetch("/api/rentals/quote", {
      method: "POST",
      cache: "no-store",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ machineId, pricing }),
    });
    if (!response.ok) throw await errorFromResponse(response);
    return (await response.json()) as RentalPriceQuote;
  } catch (error) {
    if (error instanceof RentalClientError) throw error;
    throw new RentalClientError(
      0,
      "network-error",
      "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่",
    );
  }
}

export async function readRentalError(response: Response) {
  return errorFromResponse(response);
}

/** Whether a public promotion rule applies to this machine. */
export function ruleAppliesToMachine(
  rule: Pick<PublicRentalDiscount | PublicRentalPackage, "allMachines" | "machineIds">,
  machineId: string,
) {
  return rule.allMachines || rule.machineIds.includes(machineId);
}

export function eligiblePackagesForMachine(
  promotions: RentalPromotionsResponse | null,
  machineId: string,
) {
  if (!promotions) return [] as PublicRentalPackage[];
  return promotions.packages
    .filter((rule) => ruleAppliesToMachine(rule, machineId))
    .sort(
      (left, right) =>
        left.displayOrder - right.displayOrder ||
        right.revision - left.revision ||
        left.id.localeCompare(right.id),
    );
}

export function eligibleDiscountsForMachine(
  promotions: RentalPromotionsResponse | null,
  machineId: string,
) {
  if (!promotions) return [] as PublicRentalDiscount[];
  return promotions.discounts
    .filter((rule) => ruleAppliesToMachine(rule, machineId))
    .sort(
      (left, right) =>
        right.discountPercent - left.discountPercent ||
        right.revision - left.revision ||
        left.id.localeCompare(right.id),
    );
}
