import { machineApi } from "@/lib/machine-api";
import {
  assertSelectedMachinesExist,
  promotionErrorResponse,
} from "@/lib/rental-promotion-http";
import {
  createDiscountRule,
  parseRentalDiscountInput,
} from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

export function POST(request: Request) {
  return machineApi(
    request,
    true,
    async (actor, call) => {
      const input = parseRentalDiscountInput(await request.json());
      await assertSelectedMachinesExist(call, input.allMachines, input.machineIds);
      return createDiscountRule(await authDatabase(), input, actor.id);
    },
    false,
    promotionErrorResponse,
  );
}
