import { ControllerError } from "@/lib/controller-client";
import type { Machine } from "@/lib/machine-contracts";
import { RentalPromotionError } from "@/lib/rental-promotions";

export function promotionErrorResponse(error: unknown) {
  if (error instanceof RentalPromotionError)
    return Response.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  if (error instanceof ControllerError)
    return Response.json(
      {
        error:
          error.status === 503
            ? "ตรวจสอบรายการเครื่องไม่ได้ กรุณาลองใหม่"
            : "ระบบเครื่องปฏิเสธคำขอ",
        code: "controller-unavailable",
      },
      { status: error.status === 503 ? 503 : error.status, headers: { "Cache-Control": "no-store" } },
    );
  return null;
}

/**
 * A specific-machine rule must reference machines the Controller currently
 * knows. "All machines" deliberately skips this lookup so a rule can cover
 * machines added in the future.
 */
export async function assertSelectedMachinesExist(
  call: <T>(path: string, init?: RequestInit) => Promise<T>,
  allMachines: boolean,
  machineIds: string[],
) {
  if (allMachines) return;
  const machines = await call<Machine[]>("/internal/machines");
  const known = new Set(machines.map((machine) => machine.machineId));
  const missing = machineIds.filter((id) => !known.has(id));
  if (missing.length > 0)
    throw new RentalPromotionError(
      "invalid-machines",
      "มีเครื่องที่เลือกซึ่งไม่พบในรายการเครื่องปัจจุบัน กรุณาเลือกใหม่",
      400,
    );
}
