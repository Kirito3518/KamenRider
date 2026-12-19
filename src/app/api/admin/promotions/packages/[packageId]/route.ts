import { machineApi } from "@/lib/machine-api";
import {
  assertSelectedMachinesExist,
  promotionErrorResponse,
} from "@/lib/rental-promotion-http";
import {
  deletePackageRule,
  parseRentalPackageInput,
  updatePackageRule,
} from "@/lib/rental-promotions";
import { authDatabase } from "@/lib/rental-service";

type Context = { params: Promise<{ packageId: string }> };

export function PUT(request: Request, { params }: Context) {
  return machineApi(
    request,
    true,
    async (actor, call) => {
      const { packageId } = await params;
      const input = parseRentalPackageInput(await request.json());
      await assertSelectedMachinesExist(call, input.allMachines, input.machineIds);
      return updatePackageRule(await authDatabase(), packageId, input, actor.id);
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
      const { packageId } = await params;
      return deletePackageRule(await authDatabase(), packageId);
    },
    false,
    promotionErrorResponse,
  );
}
