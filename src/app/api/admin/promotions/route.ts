import { machineApi } from "@/lib/machine-api";
import { promotionErrorResponse } from "@/lib/rental-promotion-http";
import { listAdminRentalPromotions } from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

export function GET(request: Request) {
  return machineApi(
    request,
    true,
    async () => listAdminRentalPromotions(await authDatabase()),
    false,
    promotionErrorResponse,
  );
}
