import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MachineCard } from "@/components/rent/machine-card";
import {
  formatCountdown,
  rentalStatusTone,
  type RentalMachine,
} from "@/lib/rental-machines";

const MACHINE: RentalMachine = {
  id: "machine-1",
  name: "DESKTOP-GAME",
  cpu: "AMD Ryzen 7 7800X3D",
  gpu: "NVIDIA GeForce RTX 4080",
  ram: 32,
  ramBytes: 34_359_738_368,
  storage: "—",
  priceSatang: 4000,
  status: "available",
  game: "",
};

describe("customer machine card specs", () => {
  afterEach(cleanup);

  it("shows CPU, การ์ดจอ and แรม labels with the Agent-reported specs", () => {
    render(<MachineCard machine={MACHINE} onSelect={vi.fn()} />);

    expect(screen.getByText("DESKTOP-GAME")).toBeDefined();
    expect(screen.getByText("CPU")).toBeDefined();
    expect(screen.getByText("การ์ดจอ")).toBeDefined();
    expect(screen.getByText("แรม")).toBeDefined();
    expect(screen.getByText("AMD Ryzen 7 7800X3D")).toBeDefined();
    expect(screen.getByText("NVIDIA GeForce RTX 4080")).toBeDefined();
    expect(screen.getByText("32 GB")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "เลือกเช่าเครื่อง DESKTOP-GAME" }),
    ).toBeDefined();
  });

  it("uses placeholders when the Agent has not reported hardware", () => {
    render(
      <MachineCard
        machine={{
          ...MACHINE,
          cpu: "",
          gpu: "",
          ramBytes: 0,
          ram: 0,
          status: "busy",
        }}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getAllByText("—")).toHaveLength(3);
  });
});

describe("busy machine countdown and status tones", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-17T07:30:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("ticks a live countdown inside the busy button", () => {
    render(
      <MachineCard
        machine={{
          ...MACHINE,
          status: "busy",
          leaseExpiresAtUtc: "2026-11-17T08:30:00.000Z",
        }}
        onSelect={vi.fn()}
      />,
    );

    const button = screen.getByRole("button", { name: /กำลังใช้งาน/ });
    expect(button).toBeDefined();
    expect(button.textContent).toContain("เหลือ 1:00:00");

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(button.textContent).toContain("เหลือ 59:58");
  });

  it("accounts for the server clock offset", () => {
    // Browser clock is 5 minutes behind the server clock.
    vi.setSystemTime(new Date("2026-11-17T07:25:00.000Z"));
    render(
      <MachineCard
        machine={{
          ...MACHINE,
          status: "busy",
          leaseExpiresAtUtc: "2026-11-17T08:30:00.000Z",
        }}
        clockOffsetMs={5 * 60_000}
        onSelect={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: /กำลังใช้งาน/ }).textContent,
    ).toContain("เหลือ 1:00:00");
  });

  it("falls back to the plain status label once the lease expired", () => {
    render(
      <MachineCard
        machine={{
          ...MACHINE,
          status: "busy",
          leaseExpiresAtUtc: "2026-11-17T06:30:00.000Z",
        }}
        onSelect={vi.fn()}
      />,
    );

    const button = screen.getByRole("button", { name: /กำลังใช้งาน/ });
    expect(button.textContent).toContain("กำลังใช้งาน");
    expect(button.textContent).not.toContain("เหลือ");
  });

  it("maps every status to an appropriate tone", () => {
    expect(rentalStatusTone("available")).toBe("available");
    expect(rentalStatusTone("ready")).toBe("available");
    expect(rentalStatusTone("busy")).toBe("busy");
    expect(rentalStatusTone("booting")).toBe("busy");
    expect(rentalStatusTone("awaitingPower")).toBe("busy");
    expect(rentalStatusTone("preparing")).toBe("busy");
    expect(rentalStatusTone("clearing")).toBe("busy");
    expect(rentalStatusTone("ending")).toBe("busy");
    expect(rentalStatusTone("maintenance")).toBe("maintenance");
    expect(rentalStatusTone("unreachable")).toBe("outline");
    expect(rentalStatusTone("notReady")).toBe("outline");
    expect(rentalStatusTone("unknown")).toBe("outline");
    expect(rentalStatusTone("onlineIdle")).toBe("secondary");
  });

  it("formats countdowns as h:mm:ss or mm:ss", () => {
    expect(formatCountdown(3_723_000)).toBe("1:02:03");
    expect(formatCountdown(123_000)).toBe("02:03");
    expect(formatCountdown(0)).toBe("00:00");
    expect(formatCountdown(-5_000)).toBe("00:00");
  });
});
