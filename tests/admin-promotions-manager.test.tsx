import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromotionsManager } from "@/components/admin/promotions/promotions-manager";
import type { Machine } from "@/lib/machine-contracts";

const h = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react-hot-toast", () => ({
  default: { success: h.success, error: h.error },
}));

const MACHINE: Machine = {
  machineId: "pc-1",
  approvalStatus: "approved",
  displayName: "PC ONE",
  hostname: "PC-ONE",
  cpu: "AMD Ryzen 7",
  gpu: "NVIDIA RTX 4070",
  ramBytes: 34_359_738_368,
  appliedSunshineCredentialRevision: 1,
  availability: "rentable",
  operationalState: "available",
  localIp: "192.168.1.10",
  vncLocalIp: null,
  hourlyPriceMinorUnits: 1_000,
  moonlightPort: 47989,
  sunshinePort: 47990,
  configRevision: 1,
  appliedConfigRevision: 1,
  readiness: "ready",
  canRent: true,
  lastSeenAt: "2026-12-19T03:00:00.000Z",
  agentVersion: "1.0.0",
  activeAdminVncSessions: 0,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installApi() {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/admin/promotions" && method === "GET")
      return json({ discounts: [], packages: [] });
    if (url === "/api/admin/machines" && method === "GET") return json([MACHINE]);
    if (url === "/api/admin/promotions/discounts" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return json({
        ...body,
        id: "discount-new",
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      });
    }
    if (url === "/api/admin/promotions/packages" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return json({
        ...body,
        id: "package-new",
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function createRequests(fetchSpy: ReturnType<typeof vi.fn>) {
  return fetchSpy.mock.calls.filter(([, init]) => init?.method === "POST");
}

describe("PromotionsManager", () => {
  beforeEach(() => {
    h.success.mockReset();
    h.error.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows both promotion sections and live machine legend", async () => {
    installApi();
    render(<PromotionsManager />);

    expect(await screen.findByText("ส่วนลดรายชั่วโมง")).toBeDefined();
    expect(screen.getByText("ราคาเหมา / แพ็กเกจเหมา")).toBeDefined();
    expect(await screen.findByText("ยังไม่มีส่วนลดรายชั่วโมง")).toBeDefined();
    expect(screen.getByText("ยังไม่มีแพ็กเกจเหมา")).toBeDefined();
    expect(screen.getByText("ทั้งหมด 1 เครื่อง")).toBeDefined();
    expect(screen.getAllByText("PC ONE").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "เพิ่มส่วนลด" }).length).toBeGreaterThan(0);
  });

  it("opens the hourly discount dialog, previews it, and saves valid defaults", async () => {
    const fetchSpy = installApi();
    render(<PromotionsManager />);
    await screen.findByText("ยังไม่มีส่วนลดรายชั่วโมง");

    fireEvent.click(screen.getByRole("button", { name: "เพิ่มส่วนลด" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("เพิ่มส่วนลดรายชั่วโมง")).toBeDefined();
    expect(within(dialog).getByText("ลูกค้าจะเห็นแบบนี้")).toBeDefined();
    expect(within(dialog).getByText("ทุกวัน · 06:00–12:00")).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "บันทึก" }));

    await waitFor(() => expect(createRequests(fetchSpy)).toHaveLength(1));
    const [, init] = createRequests(fetchSpy)[0];
    expect(JSON.parse(String(init.body))).toEqual({
      name: "ทุกวัน 06:00–12:00 ลด 20%",
      daysMask: 127,
      startMinute: 360,
      endMinute: 720,
      discountPercent: 20,
      allMachines: true,
      machineIds: [],
      enabled: true,
    });
    await waitFor(() =>
      expect(h.success).toHaveBeenCalledWith("เพิ่มส่วนลดรายชั่วโมงแล้ว"),
    );
    expect(await screen.findByText("ทุกวัน 06:00–12:00 ลด 20%")).toBeDefined();
  });

  it("opens the package dialog, validates a missing price, then saves refund policy", async () => {
    const fetchSpy = installApi();
    render(<PromotionsManager />);
    await screen.findByText("ยังไม่มีแพ็กเกจเหมา");

    fireEvent.click(screen.getByRole("button", { name: "เพิ่มแพ็กเกจ" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("เพิ่มแพ็กเกจเหมา")).toBeDefined();
    expect(within(dialog).getByText("คืนเงินหรือไม่เมื่อเลิกก่อนเวลา")).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "บันทึก" }));
    expect(
      await within(dialog).findByText("กรุณากรอกราคาเหมาเป็นจำนวนเต็มบาทตั้งแต่ 1 บาท"),
    ).toBeDefined();
    expect(createRequests(fetchSpy)).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText("ราคาเหมา (บาท)"), {
      target: { value: "199" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /ไม่คืนเมื่อเริ่มใช้/ }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "บันทึก" }));

    await waitFor(() => expect(createRequests(fetchSpy)).toHaveLength(1));
    const [, init] = createRequests(fetchSpy)[0];
    expect(JSON.parse(String(init.body))).toEqual({
      name: "ราคาเหมา 10 ชม.",
      hours: 10,
      priceSatang: 19_900,
      refundPolicy: "none",
      daysMask: 127,
      startMinute: 0,
      endMinute: 1_440,
      allMachines: true,
      machineIds: [],
      displayOrder: 0,
      enabled: true,
    });
    await waitFor(() =>
      expect(h.success).toHaveBeenCalledWith("เพิ่มแพ็กเกจแล้ว"),
    );
  });
});
