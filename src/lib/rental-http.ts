import { ControllerError } from "@/lib/controller-client";
import { RentalPaymentError } from "@/lib/rental-payments";

export const rentalNoStore = { "Cache-Control": "no-store" };

export function rentalPaymentErrorResponse(error: unknown) {
  if (error instanceof RentalPaymentError)
    return Response.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: rentalNoStore },
    );
  if (error instanceof ControllerError && error.status === 503)
    return Response.json(
      {
        error: "ระบบเช่ายังไม่ตอบสนอง กรุณาลองใหม่",
        code: "controller-unavailable",
      },
      { status: 503, headers: rentalNoStore },
    );
  return null;
}
