import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";

const h = vi.hoisted(() => {
  class MockControllerError extends Error {
    constructor(public status: number) {
      super("Controller unavailable");
    }
  }
  return {
    controllerRequest: vi.fn(),
    ControllerError: MockControllerError,
    session: null as null | { user: { id: string; role: string } },
    db: null as Database.Database | null,
  };
});

vi.mock("@/lib/auth", () => ({
  getAuth: async () => ({
    api: {
      getSession: async () => h.session,
    },
    options: { database: h.db },
  }),
}));

vi.mock("@/lib/controller-client", () => ({
  controllerRequest: h.controllerRequest,
  ControllerError: h.ControllerError,
}));

import { GET as getAdminPromotions } from "@/app/api/admin/promotions/route";
import { POST as postDiscount } from "@/app/api/admin/promotions/discounts/route";
import {
  DELETE as deleteDiscount,
  PUT as putDiscount,
} from "@/app/api/admin/promotions/discounts/[discountId]/route";
import { PATCH as patchDiscountEnabled } from "@/app/api/admin/promotions/discounts/[discountId]/enabled/route";
import { POST as postPackage } from "@/app/api/admin/promotions/packages/route";
import { GET as getPublicPromotions } from "@/app/api/rentals/promotions/route";
import { POST as postQuote } from "@/app/api/rentals/quote/route";
import { POST as postRentals } from "@/app/api/rentals/route";
import { ensureRentalSchema } from "@/lib/rental-payments";

const ADMIN = { user: { id: "admin-1", role: "admin" } };
const RENTER = { user: { id: "renter-1", role: "user" } };
const MACHINE = {
  machineId: "pc-1",
  approvalStatus: "approved",
  displayName: "PC ONE",
  hourlyPriceMinorUnits: 1_000,
  canRent: true,
  readiness: "ready",
  lastSeenAt: "2026-12-19T03:00:00.000Z",
};

function request(
  body?: unknown,
  options: { method?: string; origin?: string; path?: string } = {},
) {
  const method = options.method ?? (body === undefined ? "GET" : "POST");
  return new Request(`http://localhost${options.path ?? "/api/admin/promotions"}`, {
    method,
    headers: {
      origin: options.origin ?? "http://localhost",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function discountBody(overrides: Record<string, unknown> = {}) {
  return {
    name: "ลดทุกวัน 40%",
    daysMask: 127,
    startMinute: 0,
    endMinute: 1_440,
    discountPercent: 40,
    allMachines: true,
    machineIds: [],
    enabled: true,
    ...overrides,
  };
}

function packageBody(overrides: Record<string, unknown> = {}) {
  return {
    name: "ราคาเหมา 5 ชม.",
    hours: 5,
    priceSatang: 19_900,
    refundPolicy: "prorated",
    daysMask: 127,
    startMinute: 0,
    endMinute: 1_440,
    allMachines: true,
    machineIds: [],
    displayOrder: 0,
    enabled: true,
    ...overrides,
  };
}



describe("promotion admin, public and quote routes", () => {
  beforeEach(() => {
    process.env.BETTER_AUTH_URL = "http://localhost";
    h.session = ADMIN;
    h.controllerRequest.mockReset();
    h.controllerRequest.mockImplementation(async (path: string) => {
      if (path === "/internal/machines") return [MACHINE];
      throw new h.ControllerError(404);
    });
    const db = new Database(":memory:");
    db.exec(
      "CREATE TABLE user(id TEXT PRIMARY KEY, name TEXT, email TEXT, balanceSatang INTEGER NOT NULL DEFAULT 0, updatedAt TEXT);",
    );
    db.prepare("INSERT INTO user(id, name, email, balanceSatang, updatedAt) VALUES (?, ?, ?, ?, ?)").run(
      "renter-1",
      "Renter",
      "renter@example.com",
      100_000,
      new Date(0).toISOString(),
    );
    ensureRentalSchema(db);
    h.db = db;
  });

  afterEach(() => {
    h.db?.close();
    h.db = null;
    h.session = null;
  });

  it("keeps promotion administration behind the admin role and same-origin writes", async () => {
    h.session = null;
    expect((await getAdminPromotions(request())).status).toBe(401);
    h.session = RENTER;
    expect((await getAdminPromotions(request())).status).toBe(403);
    expect((await postDiscount(request(discountBody()))).status).toBe(403);

    h.session = ADMIN;
    const crossOrigin = await postDiscount(
      request(discountBody(), { origin: "https://evil.example" }),
    );
    expect(crossOrigin.status).toBe(403);
    expect(
      (h.db!.prepare("SELECT count(*) AS count FROM rental_discounts").get() as { count: number }).count,
    ).toBe(0);
  });

  it("creates, edits, toggles, lists and deletes an hourly discount via admin routes", async () => {
    const createdResponse = await postDiscount(request(discountBody()));
    expect(createdResponse.status).toBe(200);
    const created = await createdResponse.json();
    expect(created).toMatchObject({
      name: "ลดทุกวัน 40%",
      discountPercent: 40,
      enabled: true,
      revision: 1,
    });

    const put = await putDiscount(
      request(discountBody({ discountPercent: 30, enabled: false }), {
        method: "PUT",
        path: `/api/admin/promotions/discounts/${created.id}`,
      }),
      { params: Promise.resolve({ discountId: created.id }) },
    );
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({
      discountPercent: 30,
      enabled: false,
      revision: 2,
    });

    const patched = await patchDiscountEnabled(
      request({ enabled: true }, {
        method: "PATCH",
        path: `/api/admin/promotions/discounts/${created.id}/enabled`,
      }),
      { params: Promise.resolve({ discountId: created.id }) },
    );
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ enabled: true, revision: 3 });

    const list = await (await getAdminPromotions(request())).json();
    expect(list.discounts).toHaveLength(1);
    expect(list.packages).toEqual([]);

    const deleted = await deleteDiscount(
      request(undefined, {
        method: "DELETE",
        path: `/api/admin/promotions/discounts/${created.id}`,
      }),
      { params: Promise.resolve({ discountId: created.id }) },
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true });
  });

  it("validates selected machines against the live machine catalog", async () => {
    const invalid = await postDiscount(
      request(
        discountBody({ allMachines: false, machineIds: ["missing-machine"] }),
      ),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: "invalid-machines" });

    h.controllerRequest.mockImplementation(async (path: string) => {
      if (path === "/internal/machines") return [MACHINE];
      throw new h.ControllerError(404);
    });
    const valid = await postDiscount(
      request(discountBody({ allMachines: false, machineIds: ["pc-1"] })),
    );
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({
      allMachines: false,
      machineIds: ["pc-1"],
    });
  });

  it("validates package payloads and creates a package", async () => {
    const invalid = await postPackage(
      request(packageBody({ priceSatang: 19_950 })),
    );
    expect(invalid.status).toBe(400);

    const response = await postPackage(request(packageBody()));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      name: "ราคาเหมา 5 ชม.",
      hours: 5,
      priceSatang: 19_900,
      refundPolicy: "prorated",
      displayOrder: 0,
      revision: 1,
    });
  });

  it("serves active public promotions without admin-only fields", async () => {
    await postDiscount(request(discountBody()));
    await postPackage(request(packageBody()));

    const response = await getPublicPromotions();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.discounts).toHaveLength(1);
    expect(body.packages).toHaveLength(1);
    expect(body.serverTimeUtc).toBeTruthy();
    expect(body.refreshAtUtc).toBeTruthy();
    expect(body.packages[0]).not.toHaveProperty("createdAt");
    expect(body.packages[0]).not.toHaveProperty("updatedAt");
  });

  it("quotes regular and package prices from server rules, not client amounts", async () => {
    await postDiscount(request(discountBody()));
    const packageResponse = await postPackage(request(packageBody()));
    const pkg = await packageResponse.json();
    h.session = RENTER;

    const regularResponse = await postQuote(
      request(
        {
          machineId: "pc-1",
          pricing: { kind: "regular", hours: 2 },
        },
        { path: "/api/rentals/quote" },
      ),
    );
    expect(regularResponse.status).toBe(200);
    const regular = await regularResponse.json();
    expect(regular).toMatchObject({
      pricing: { kind: "regular", hours: 2 },
      originalTotalSatang: 2_000,
      discountSatang: 800,
      totalSatang: 1_200,
    });
    expect(regular.pricingFingerprint).toHaveLength(64);
    expect(regular.pricing.slots[0]).toMatchObject({
      regularSatang: 1_000,
      discountSatang: 400,
      chargedSatang: 600,
    });

    const packageQuote = await postQuote(
      request(
        {
          machineId: "pc-1",
          pricing: {
            kind: "package",
            packageId: pkg.id,
            packageRevision: 1,
          },
        },
        { path: "/api/rentals/quote" },
      ),
    );
    expect(packageQuote.status).toBe(200);
    expect(await packageQuote.json()).toMatchObject({
      pricing: {
        kind: "package",
        packageId: pkg.id,
        packageRevision: 1,
        hours: 5,
        priceSatang: 19_900,
        refundPolicy: "prorated",
      },
      totalSatang: 19_900,
      discountSatang: 0,
    });
  });

  it("books a quoted package through POST /api/rentals with package hours sent to Controller", async () => {
    const packageResponse = await postPackage(request(packageBody()));
    const pkg = await packageResponse.json();
    h.session = RENTER;
    const quote = await (
      await postQuote(
        request(
          {
            machineId: "pc-1",
            pricing: {
              kind: "package",
              packageId: pkg.id,
              packageRevision: pkg.revision,
            },
          },
          { path: "/api/rentals/quote" },
        ),
      )
    ).json();

    h.controllerRequest.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/internal/machines") return [MACHINE];
      if (path === "/internal/leases" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          idempotencyKey: string;
          durationSeconds: number;
        };
        expect(body.durationSeconds).toBe(5 * 3_600);
        return {
          id: "controller-lease-1",
          paymentId: body.idempotencyKey,
          userId: "renter-1",
          machineId: "pc-1",
          state: "preparing",
          revision: 1,
          startsAtUtc: null,
          expiresAtUtc: null,
          pendingRevision: null,
          endedAtUtc: null,
        };
      }
      throw new h.ControllerError(404);
    });

    const response = await postRentals(
      request(
        {
          machineId: "pc-1",
          requestId: crypto.randomUUID(),
          pricing: {
            kind: "package",
            packageId: pkg.id,
            packageRevision: pkg.revision,
          },
          pricingFingerprint: quote.pricingFingerprint,
        },
        { path: "/api/rentals" },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rentalId: expect.any(String),
      state: "preparing",
      balanceSatang: 80_100,
    });
    const payment = h.db!
      .prepare(
        "SELECT pricing_mode, package_name, package_refund_policy, amount_satang FROM rental_payments",
      )
      .get();
    expect(payment).toEqual({
      pricing_mode: "package",
      package_name: "ราคาเหมา 5 ชม.",
      package_refund_policy: "prorated",
      amount_satang: 19_900,
    });
  });

  it("requires login and validated pricing for quotes", async () => {
    h.session = null;
    expect(
      (
        await postQuote(
          request(
            { machineId: "pc-1", pricing: { kind: "regular", hours: 1 } },
            { path: "/api/rentals/quote" },
          ),
        )
      ).status,
    ).toBe(401);

    h.session = RENTER;
    expect(
      (
        await postQuote(
          request(
            { machineId: "pc-1", pricing: { kind: "regular", hours: 0 } },
            { path: "/api/rentals/quote" },
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await postQuote(
          request(
            { machineId: "pc-1", pricing: { kind: "package", packageId: "missing", packageRevision: 1 } },
            { path: "/api/rentals/quote" },
          ),
        )
      ).status,
    ).toBe(409);
  });
});
