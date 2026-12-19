import type { Machine } from "@/lib/machine-contracts";
import type {
  RentalDiscountInput,
  RentalDiscountRule,
  RentalPackageInput,
  RentalPackageRule,
  RentalPromotionAdminResponse,
} from "@/lib/rental-promotion-types";

export class PromotionApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PromotionApiError";
    this.status = status;
    this.code = code;
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | { error?: string; code?: string }
    | T
    | null;
  if (!response.ok) {
    const error = (payload ?? {}) as { error?: string; code?: string };
    throw new PromotionApiError(
      response.status,
      error.code || "request-failed",
      error.error || "ดำเนินการไม่สำเร็จ กรุณาลองใหม่",
    );
  }
  return payload as T;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
    return await readResponse<T>(response);
  } catch (error) {
    if (error instanceof PromotionApiError) throw error;
    throw new PromotionApiError(
      0,
      "network-error",
      "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่",
    );
  }
}

export function promotionErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "ดำเนินการไม่สำเร็จ กรุณาลองใหม่";
}

export async function loadAdminPromotions() {
  return request<RentalPromotionAdminResponse>("/api/admin/promotions");
}

export async function loadPromotionMachines() {
  return request<Machine[]>("/api/admin/machines");
}

export async function createDiscount(input: RentalDiscountInput) {
  return request<RentalDiscountRule>("/api/admin/promotions/discounts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateDiscount(
  id: string,
  input: RentalDiscountInput,
) {
  return request<RentalDiscountRule>(
    `/api/admin/promotions/discounts/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

export async function toggleDiscount(id: string, enabled: boolean) {
  return request<RentalDiscountRule>(
    `/api/admin/promotions/discounts/${encodeURIComponent(id)}/enabled`,
    { method: "PATCH", body: JSON.stringify({ enabled }) },
  );
}

export async function deleteDiscount(id: string) {
  return request<{ deleted: true }>(
    `/api/admin/promotions/discounts/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export async function createPackage(input: RentalPackageInput) {
  return request<RentalPackageRule>("/api/admin/promotions/packages", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updatePackage(id: string, input: RentalPackageInput) {
  return request<RentalPackageRule>(
    `/api/admin/promotions/packages/${encodeURIComponent(id)}`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

export async function togglePackage(id: string, enabled: boolean) {
  return request<RentalPackageRule>(
    `/api/admin/promotions/packages/${encodeURIComponent(id)}/enabled`,
    { method: "PATCH", body: JSON.stringify({ enabled }) },
  );
}

export async function deletePackage(id: string) {
  return request<{ deleted: true }>(
    `/api/admin/promotions/packages/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}
