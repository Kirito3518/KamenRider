import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RentalDialog } from "@/components/rent/rental-dialog";
import { buildPackageQuote, buildRegularQuote } from "@/lib/rental-pricing";
import type { RentalPromotionsResponse } from "@/lib/rental-promotion-types";
import type { RentalMachine } from "@/lib/rental-machines";

const h = vi.hoisted(() => ({
  session: null as null | { user: { id: string; balanceSatang: number } },
  push: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  refetch: vi.fn(async () => ({ data: null })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.push, refresh: vi.fn() }),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: h.session, isPending: false, refetch: h.refetch }),
  },
}));

vi.mock("react-hot-toast", () => ({
  default: { success: h.success, error: h.error },
}));

const MACHINE: RentalMachine = {
  id: "pc-1",
  name: "PC ONE",
  cpu: "AMD Ryzen 7",
  gpu: "NVIDIA RTX 4070",
  ram: 32,
  ramBytes: 34_359_738_368,
  storage: "—",
  priceSatang: 1_000,
  status: "available",
  game: "",
};

const EMPTY_PROMOTIONS: RentalPromotionsResponse = {
  discounts: [],
  packages: [],
  serverTimeUtc: "2026-12-19T12:00:00.000Z",
  refreshAtUtc: null,
};

const DISCOUNT_RULE = {
  id: "discount-1",
  name: "เที่ยงคืนลด 40%",
  daysMask: 127,
  startMinute: 0,
  endMinute: 1_440,
  discountPercent: 40,
  allMachines: true,
  machineIds: [],
  enabled: true,
  revision: 1,
};

const PACKAGE_RULE = {
  id: "package-1",
  name: "ราคาเหมา 5 ชม.",
  hours: 5,
  priceSatang: 19_900,
  refundPolicy: "prorated" as const,
  daysMask: 127,
  startMinute: 0,
  endMinute: 1_440,
  allMachines: true,
  machineIds: [],
  displayOrder: 0,
  enabled: true,
  revision: 3,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function quoteForPricing(pricing: { kind: string; hours?: number; packageId?: string }) {
  if (pricing.kind === "package") {
    return buildPackageQuote({
      pkg: {
        id: PACKAGE_RULE.id,
        name: PACKAGE_RULE.name,
        hours: PACKAGE_RULE.hours,
        priceSatang: PACKAGE_RULE.priceSatang,
        refundPolicy: PACKAGE_RULE.refundPolicy,
        revision: PACKAGE_RULE.revision,
      },
      nowMs: Date.parse("2026-12-19T12:00:00.000Z"),
    });
  }
  return buildRegularQuote({
    hourlyPriceSatang: MACHINE.priceSatang,
    hours: pricing.hours ?? 1,
    startMs: Date.parse("2026-12-19T12:00:00.000Z"),
    rules: [],
  });
}

function installApi(options: {
  promotions?: RentalPromotionsResponse;
  quote?: (pricing: { kind: string; hours?: number; packageId?: string }, requestBody: Record<string, unknown>) => unknown;
  submit?: (body: Record<string, unknown>) => Response;
} = {}) {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/rentals/promotions")
      return json(options.promotions ?? EMPTY_PROMOTIONS);
    if (url === "/api/rentals/quote") {
      const body = JSON.parse(String(init?.body)) as {
        machineId: string;
        pricing: { kind: string; hours?: number; packageId?: string };
      };
      return json(
        options.quote
          ? options.quote(body.pricing, body as unknown as Record<string, unknown>)
          : quoteForPricing(body.pricing),
      );
    }
    if (url === "/api/rentals" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (options.submit) return options.submit(body);
      return json({
        rentalId: "rental-1",
        state: "preparing",
        balanceSatang: 98_000,
        repeated: false,
      });
    }
    if (url === "/api/rentals/promotions") return json(EMPTY_PROMOTIONS);
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function renderDialog(onClose = vi.fn()) {
  return render(
    <>
      <RentalDialog
        machine={MACHINE}
        onClose={onClose}
        returnFocusRef={{ current: null }}
      />
    </>,
  );
}

describe("RentalDialog", () => {
  beforeEach(() => {
    h.session = null;
    h.push.mockReset();
    h.success.mockReset();
    h.error.mockReset();
    h.refetch.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("asks guests to sign in instead of showing the payment form", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    renderDialog();

    expect(screen.getByText("กรุณาเข้าสู่ระบบก่อนทำการเช่า")).toBeDefined();
    expect(screen.getByText("เข้าสู่ระบบ / สมัครสมาชิก").getAttribute("href")).toBe("/login");
    expect(screen.queryByRole("button", { name: "ยืนยันการเช่า" })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows the quoted total for the selected hours", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    const fetchSpy = installApi();
    renderDialog();

    expect(screen.getByText("฿10.00 / ชั่วโมง")).toBeDefined();
    expect(await screen.findByText("฿10.00")).toBeDefined();
    expect(screen.getByText("฿1,000.00")).toBeDefined();

    fireEvent.change(screen.getByLabelText("ระยะเวลาเช่า (ชั่วโมง)"), {
      target: { value: "3" },
    });
    expect(await screen.findByText("฿30.00")).toBeDefined();
    expect(
      fetchSpy.mock.calls.some(([url]) => url === "/api/rentals/quote"),
    ).toBe(true);
  });

  it("shows discounted hourly slots from the quote", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    installApi({
      promotions: {
        ...EMPTY_PROMOTIONS,
        discounts: [DISCOUNT_RULE],
      },
      quote: (pricing) =>
        buildRegularQuote({
          hourlyPriceSatang: MACHINE.priceSatang,
          hours: pricing.hours ?? 1,
          startMs: Date.parse("2026-12-19T12:00:00.000Z"),
          rules: [
            {
              id: DISCOUNT_RULE.id,
              name: DISCOUNT_RULE.name,
              revision: 1,
              discountPercent: 40,
              updatedAt: 1,
              daysMask: 127,
              startMinute: 0,
              endMinute: 1_440,
            },
          ],
        }),
    });
    renderDialog();

    expect(await screen.findByText(/เที่ยงคืนลด 40%/)).toBeDefined();
    expect((await screen.findAllByText("฿6.00")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ลด 40%/).length).toBeGreaterThan(0);
    expect(screen.getByText("−฿4.00")).toBeDefined();
    expect(screen.getByText("ยอดชำระ")).toBeDefined();
  });

  it("lets the customer choose a package and locks its hours and price", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    const fetchSpy = installApi({
      promotions: { ...EMPTY_PROMOTIONS, packages: [PACKAGE_RULE] },
    });
    renderDialog();

    const packageRadio = await screen.findByRole("radio", {
      name: /ราคาเหมา 5 ชม\./,
    });
    fireEvent.click(packageRadio);

    expect((await screen.findAllByText("฿199.00")).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("ระยะเวลาเช่า (ชั่วโมง)")).toBeNull();
    expect(screen.getAllByText(/คืนตามเวลาที่เหลือ/).length).toBeGreaterThan(0);

    const confirm = await screen.findByRole("button", { name: "ยืนยันการเช่า" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);

    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/my-machines"));
    const submitCall = fetchSpy.mock.calls.find(
      ([url, init]) => url === "/api/rentals" && init?.method === "POST",
    );
    expect(submitCall).toBeDefined();
    expect(JSON.parse(String(submitCall?.[1]?.body))).toMatchObject({
      machineId: "pc-1",
      pricing: {
        kind: "package",
        packageId: "package-1",
        packageRevision: 3,
      },
    });
  });

  it("blocks the purchase when the balance is insufficient", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 500 } };
    installApi();
    renderDialog();

    expect(await screen.findByText("ยอดเงินไม่เพียงพอ")).toBeDefined();
    const submit = screen.getByRole("button", { name: "ยืนยันการเช่า" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("creates a regular rental with the quoted pricing and payload", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    const onClose = vi.fn();
    const fetchSpy = installApi();
    renderDialog(onClose);

    const confirm = await screen.findByRole("button", { name: "ยืนยันการเช่า" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);

    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/my-machines"));
    const submitCall = fetchSpy.mock.calls.find(
      ([url, init]) => url === "/api/rentals" && init?.method === "POST",
    );
    expect(submitCall).toBeDefined();
    const body = JSON.parse(String(submitCall?.[1]?.body));
    expect(body.machineId).toBe("pc-1");
    expect(body.pricing).toEqual({ kind: "regular", hours: 1 });
    expect(body.pricingFingerprint).toHaveLength(64);
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(onClose).toHaveBeenCalled();
    expect(h.success).toHaveBeenCalledWith("ชำระเงินแล้ว ไปกดเปิดเครื่องในหน้าเครื่องของฉัน");
  });

  it("shows the server's refusal message and stays on the dialog", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    installApi({
      submit: () => json({ error: "เครื่องนี้ไม่พร้อมให้เช่าในขณะนี้" }, 409),
    });
    renderDialog();

    const confirm = await screen.findByRole("button", { name: "ยืนยันการเช่า" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);

    expect(await screen.findByText("เครื่องนี้ไม่พร้อมให้เช่าในขณะนี้")).toBeDefined();
    expect(h.push).not.toHaveBeenCalled();
  });

  it("refreshes the quote and never auto-charges when the price changed", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    let quoteCalls = 0;
    installApi({
      quote: (pricing) => {
        quoteCalls += 1;
        const base = quoteForPricing(pricing);
        if (quoteCalls === 1) return base;
        return {
          ...base,
          totalSatang: base.totalSatang + 200,
          pricingFingerprint: "b".repeat(64),
          pricing: {
            ...base.pricing,
            slots:
              base.pricing.kind === "regular"
                ? base.pricing.slots.map((slot) => ({
                    ...slot,
                    chargedSatang: slot.chargedSatang + (slot.slotIndex === 0 ? 200 : 0),
                  }))
                : [],
          },
        };
      },
      submit: () => json({ error: "ราคาหรือเงื่อนไขเปลี่ยนแล้ว", code: "quote-changed" }, 409),
    });
    renderDialog();

    const confirm = await screen.findByRole("button", { name: "ยืนยันการเช่า" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);

    expect(await screen.findByText("ราคาหรือเงื่อนไขเปลี่ยนแล้ว")).toBeDefined();
    await waitFor(() => expect(quoteCalls).toBeGreaterThanOrEqual(2));
    expect(h.push).not.toHaveBeenCalled();
  });

  it("keeps the same request id for retry after an unknown outcome", async () => {
    h.session = { user: { id: "renter-1", balanceSatang: 100_000 } };
    let attempts = 0;
    const seenRequestIds: string[] = [];
    const fetchSpy = installApi({
      submit: (body) => {
        attempts += 1;
        seenRequestIds.push(String(body.requestId));
        if (attempts === 1)
          return json(
            { error: "ระบบเช่ายังไม่ตอบสนอง", code: "controller-unavailable" },
            503,
          );
        return json({
          rentalId: "rental-1",
          state: "preparing",
          balanceSatang: 98_000,
          repeated: false,
        });
      },
    });
    renderDialog();

    const confirm = await screen.findByRole("button", { name: "ยืนยันการเช่า" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await screen.findByText("ยังไม่ทราบผลของรายการเดิม")).toBeDefined();

    const retry = await screen.findByRole("button", {
      name: "ตรวจสอบรายการเดิมอีกครั้ง",
    });
    fireEvent.click(retry);
    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/my-machines"));
    expect(seenRequestIds).toHaveLength(2);
    expect(seenRequestIds[0]).toBe(seenRequestIds[1]);
    expect(
      fetchSpy.mock.calls.filter(
        ([url, init]) => url === "/api/rentals" && init?.method === "POST",
      ),
    ).toHaveLength(2);
  });
});
