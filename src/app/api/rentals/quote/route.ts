import { machineApi } from "@/lib/machine-api";
import type { Machine } from "@/lib/machine-contracts";
import {
  buildPackageQuote,
  buildRegularQuote,
  type PricedDiscountRule,
} from "@/lib/rental-pricing";
import { rentalPaymentErrorResponse } from "@/lib/rental-http";
import {
  parseRentalPricingSelection,
  type RentalPricingSelection,
} from "@/lib/rental-promotion-types";
import {
  listDiscountRulesForMachine,
  resolvePackageSelection,
} from "@/lib/rental-promotions";
import { RentalPaymentError } from "@/lib/rental-payments";
import { authDatabase } from "@/lib/rental-service";

function parseQuoteBody(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new TypeError("Invalid request");
  const record = body as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => key !== "machineId" && key !== "pricing")
  )
    throw new TypeError("Unexpected request field");
  const machineId = record.machineId;
  if (
    typeof machineId !== "string" ||
    !machineId.trim() ||
    machineId.length > 128
  )
    throw new TypeError("Invalid machine");
  const pricing = parseRentalPricingSelection(record.pricing);
  if (!pricing) throw new TypeError("Invalid pricing");
  return { machineId, pricing };
}

function validateMachinePrice(machine: Machine) {
  if (
    !Number.isSafeInteger(machine.hourlyPriceMinorUnits) ||
    machine.hourlyPriceMinorUnits < 100 ||
    machine.hourlyPriceMinorUnits % 100 !== 0
  )
    throw new RentalPaymentError(
      "invalid-price",
      "ราคาต่อชั่วโมงของเครื่องนี้ต้องเป็นจำนวนเต็มบาท กรุณาติดต่อผู้ดูแล",
      409,
    );
}

async function quoteForSelection(
  machine: Machine,
  pricing: RentalPricingSelection,
  nowMs: number,
) {
  const database = await authDatabase();
  validateMachinePrice(machine);
  if (pricing.kind === "regular") {
    const rules: PricedDiscountRule[] = listDiscountRulesForMachine(
      database,
      machine.machineId,
    ).map((rule) => ({
      id: rule.id,
      name: rule.name,
      revision: rule.revision,
      discountPercent: rule.discountPercent,
      updatedAt: rule.updatedAt,
      daysMask: rule.daysMask,
      startMinute: rule.startMinute,
      endMinute: rule.endMinute,
    }));
    return buildRegularQuote({
      hourlyPriceSatang: machine.hourlyPriceMinorUnits,
      hours: pricing.hours,
      startMs: nowMs,
      rules,
    });
  }
  const resolved = resolvePackageSelection(database, {
    packageId: pricing.packageId,
    packageRevision: pricing.packageRevision,
    machineId: machine.machineId,
    nowMs,
  });
  if (!resolved.ok) {
    if (resolved.code === "package-changed")
      throw new RentalPaymentError(
        "package-changed",
        "แพ็กเกจนี้ถูกแก้ไขแล้ว กรุณาตรวจสอบราคาและเงื่อนไขอีกครั้ง",
        409,
      );
    throw new RentalPaymentError(
      "package-unavailable",
      "แพ็กเกจนี้ไม่เปิดให้ซื้อในวันเวลานี้หรือไม่สามารถใช้กับเครื่องนี้ได้",
      409,
    );
  }
  return buildPackageQuote({ pkg: resolved.rule, nowMs });
}

export function POST(request: Request) {
  return machineApi(
    request,
    false,
    async (_actor, call) => {
      const { machineId, pricing } = parseQuoteBody(await request.json());
      const machines = await call<Machine[]>("/internal/machines");
      const machine = machines.find((item) => item.machineId === machineId);
      if (!machine || machine.approvalStatus !== "approved" || machine.canRent !== true)
        throw new RentalPaymentError(
          "machine-unavailable",
          "เครื่องนี้ไม่พร้อมให้เช่าในขณะนี้",
          409,
        );
      return quoteForSelection(machine, pricing, Date.now());
    },
    false,
    rentalPaymentErrorResponse,
  );
}
