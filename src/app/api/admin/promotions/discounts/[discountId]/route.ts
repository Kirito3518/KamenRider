import { machineApi } from "@/lib/machine-api";
import {
  assertSelectedMachinesExist,
  promotionErrorResponse,
} from "@/lib/rental-promotion-http";
import {
  deleteDiscountRule,
  parseRentalDiscountInput,
  updateDiscountRule,
} from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

type Context = { params: Promise<{ discountId: string }> };

export function PUT(request: Request, { params }: Context) {
  return machineApi(
    request,
    true,
    async (actor, call) => {
      const { discountId } = await params;
      const input = parseRentalDiscountInput(await request.json());
      await assertSelectedMachinesExist(call, input.allMachines, input.machineIds);
      return updateDiscountRule(await authDatabase(), discountId, input, actor.id);
    },
    false,
    promotionErrorResponse,
  );
}

export function DELETE(request: Request, { params }: Context) {
  return machineApi(
    request,
    true,
    async () => {
      const { discountId } = await params;
      return deleteDiscountRule(await authDatabase(), discountId);
    },
    false,
    promotionErrorResponse,
  );
}
