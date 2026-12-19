import { machineApi } from "@/lib/machine-api";
import { promotionErrorResponse } from "@/lib/rental-promotion-http";
import {
  parseEnabledBody,
  setPackageEnabled,
} from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

type Context = { params: Promise<{ packageId: string }> };

export function PATCH(request: Request, { params }: Context) {
  return machineApi(
    request,
    true,
    async (actor) => {
      const { packageId } = await params;
      const enabled = parseEnabledBody(await request.json());
      return setPackageEnabled(
        await authDatabase(),
        packageId,
        enabled,
        actor.id,
      );
    },
    false,
    promotionErrorResponse,
  );
}
