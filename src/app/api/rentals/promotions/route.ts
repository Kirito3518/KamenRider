import { authDatabase } from "@/lib/rental-service";
import { getPublicRentalPromotions } from "@/lib/rental-promotions";

export function GET() {
  return authDatabase()
    .then((database) =>
      Response.json(getPublicRentalPromotions(database), {
        headers: { "Cache-Control": "no-store" },
      }),
    )
    .catch(() =>
      Response.json(
        { error: "โหลดโปรโมชั่นไม่สำเร็จ กรุณาลองใหม่", code: "promotions-unavailable" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      ),
    );
}
