import { machineApi } from "@/lib/machine-api";
import { promotionErrorResponse } from "@/lib/rental-promotion-http";
import {
  parseEnabledBody,
  setDiscountEnabled,
} from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

type Context = { params: Promise<{ discountId: string }> };

export function PATCH(request: Request, { params }: Context) {
  return machineApi(
    request,
    true,
    async (actor) => {
      const { discountId } = await params;
      const enabled = parseEnabledBody(await request.json());
      return setDiscountEnabled(
        await authDatabase(),
        discountId,
        enabled,
        actor.id,
      );
    },
    false,
    promotionErrorResponse,
  );
}
