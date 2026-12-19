"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Clock3,
  Info,
  Minus,
  Plus,
  RefreshCw,
  TicketPercent,
  Wallet,
} from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";
import { formatBalance } from "@/lib/money";
import { formatRamBytes, formatSpec } from "@/lib/machine-specs";
import { cn } from "@/lib/utils";
import { useRentalPromotions } from "@/hooks/use-rental-promotions";
import {
  eligibleDiscountsForMachine,
  eligiblePackagesForMachine,
  fetchRentalQuote,
  ruleAppliesToMachine,
} from "@/components/rent/rental-promotion-client";
import {
  formatBangkokClock,
  formatBangkokMinute,
  formatDaysMask,
  rentalRefundPolicyLabels,
  type RentalPriceQuote,
  type RentalPricingSlot,
} from "@/lib/rental-promotion-types";
import { type RentalMachine } from "@/lib/rental-machines";

const MAX_HOURS = 24;

const PACKAGE_REFUND_NOTE = {
  prorated:
    "คืนค่าแพ็กเกจตามสัดส่วนเวลาที่ไม่ได้ใช้จริง เมื่อสิ้นสุดก่อนกำหนด (คิดจากราคาแพ็กเกจ)",
  none: "ไม่คืนค่าแพ็กเกจเมื่อเริ่มใช้งานแล้ว · ค่าต่อเวลาที่ยังไม่ได้ใช้ยังคืนตามปกติ",
} as const;

function quoteKey(quote: RentalPriceQuote | null) {
  if (!quote) return null;
  return quote.pricing.kind === "regular"
    ? `regular:${quote.pricing.hours}`
    : `package:${quote.pricing.packageId}:${quote.pricing.packageRevision}`;
}

function QuoteSlotRow({
  slot,
  index,
}: {
  slot: RentalPricingSlot;
  index: number;
}) {
  const discounted = slot.discounts.length > 0 && slot.discountSatang > 0;
  const seen = new Set<string>();
  const labels = slot.discounts.filter((discount) => {
    const key = `${discount.promotionId}:${discount.promotionRevision}:${discount.percent}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (
    <div className="flex items-start justify-between gap-3 px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-xs font-medium tabular-nums">
          ชั่วโมงที่ {index + 1} · {formatBangkokClock(slot.startsAtUtc)}–
          {formatBangkokClock(slot.endsAtUtc)}
        </p>
        {discounted ? (
          <div className="flex flex-wrap gap-1">
            {labels.map((discount) => (
              <Badge
                key={`${discount.promotionId}:${discount.promotionRevision}:${discount.percent}`}
                variant="secondary"
                className="max-w-full"
              >
                <span className="truncate">
                  {discount.promotionName} · ลด {discount.percent}%
                </span>
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">ราคาปกติ</p>
        )}
      </div>
      <div className="shrink-0 text-right tabular-nums">
        {discounted ? (
          <p className="text-xs text-muted-foreground line-through">
            {formatBalance(slot.regularSatang)}
          </p>
        ) : null}
        <p className="text-sm font-medium">{formatBalance(slot.chargedSatang)}</p>
      </div>
    </div>
  );
}

function QuoteBreakdown({ quote }: { quote: RentalPriceQuote }) {
  if (quote.pricing.kind === "package") {
    const pricing = quote.pricing;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              <TicketPercent aria-hidden className="size-4 text-primary" />
              <span className="break-words">{pricing.name}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {pricing.hours} ชั่วโมง · {rentalRefundPolicyLabels[pricing.refundPolicy]}
            </p>
          </div>
          <p className="shrink-0 text-lg font-bold tabular-nums text-primary">
            {formatBalance(pricing.priceSatang)}
          </p>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {PACKAGE_REFUND_NOTE[pricing.refundPolicy]}
        </p>
        <p className="text-xs text-muted-foreground">
          ราคาแพ็กเกจไม่นำส่วนลดรายชั่วโมงมาซ้อน และการต่อเวลาเป็นราคาปกติ
        </p>
      </div>
    );
  }

  const pricing = quote.pricing;
  const hasDiscount = pricing.slots.some(
    (slot) => slot.discounts.length > 0 && slot.discountSatang > 0,
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Clock3 aria-hidden className="size-4 text-primary" />
          รายการราคา {pricing.hours} ชั่วโมง
        </p>
        {hasDiscount ? (
          <Badge>ลด {formatBalance(quote.discountSatang)}</Badge>
        ) : (
          <Badge variant="outline">ไม่มีส่วนลดในช่วงเวลานี้</Badge>
        )}
      </div>
      {hasDiscount ? (
        <div className="max-h-56 overflow-y-auto rounded-xl border">
          <div className="divide-y">
            {pricing.slots.map((slot, index) => (
              <QuoteSlotRow key={slot.slotIndex} slot={slot} index={index} />
            ))}
          </div>
        </div>
      ) : null}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        คิดช่วงเวลาและส่วนลดจากเวลาที่ชำระเงินตามเวลาไทย; ช่วงที่อยู่นอกโปรคิดราคาปกติ
      </p>
      <dl className="flex flex-col gap-2 rounded-2xl bg-muted/50 p-3 text-sm">
        {hasDiscount ? (
          <>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">ราคาก่อนลด</dt>
              <dd className="tabular-nums">
                {formatBalance(quote.originalTotalSatang)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">ส่วนลดรวม</dt>
              <dd className="tabular-nums text-status-available">
                −{formatBalance(quote.discountSatang)}
              </dd>
            </div>
          </>
        ) : null}
        <div className="flex justify-between gap-3 border-t pt-2">
          <dt className="font-medium">ยอดชำระ</dt>
          <dd className="text-base font-bold tabular-nums text-primary">
            {formatBalance(quote.totalSatang)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function RentalDialog({
  machine,
  onClose,
  returnFocusRef,
  available = true,
}: {
  machine: RentalMachine | null;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  /** False when the selected machine stopped being rentable while the dialog was open. */
  available?: boolean;
}) {
  const router = useRouter();
  const { data: session, isPending: sessionPending, refetch } = authClient.useSession();
  const sessionUserId = session?.user.id ?? "";
  const open = Boolean(machine);
  const {
    data: promotions,
    loading: promotionsLoading,
    error: promotionsError,
    reload: reloadPromotions,
  } = useRentalPromotions(open && Boolean(sessionUserId) && !sessionPending);

  const [hours, setHours] = useState("1");
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [quote, setQuote] = useState<RentalPriceQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [quoteVersion, setQuoteVersion] = useState(0);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [planNotice, setPlanNotice] = useState("");
  const durationRef = useRef<HTMLInputElement>(null);

  const numericHours = Number(hours);
  const validHours =
    Number.isSafeInteger(numericHours) &&
    numericHours >= 1 &&
    numericHours <= MAX_HOURS;
  const machineId = machine?.id ?? "";
  const eligiblePackages = machine
    ? eligiblePackagesForMachine(promotions, machine.id)
    : [];
  const selectedPackage = selectedPackageId
    ? eligiblePackages.find((rule) => rule.id === selectedPackageId) ?? null
    : null;
  const selectedPackageRuleId = selectedPackage?.id ?? "";
  const selectedPackageRevision = selectedPackage?.revision ?? 0;
  const activePlan = selectedPackage ? "package" : "regular";
  const activeDiscounts = machine
    ? eligibleDiscountsForMachine(promotions, machine.id)
    : [];
  const desiredKey = selectedPackage
    ? `package:${selectedPackage.id}:${selectedPackage.revision}`
    : validHours
      ? `regular:${numericHours}`
      : null;
  const activeQuoteKey = quoteKey(quote);
  const quoteMatches = Boolean(
    quote && desiredKey && activeQuoteKey === desiredKey,
  );
  const displayedQuote = uncertain ? quote : quoteMatches ? quote : null;
  const priceSatang = machine?.priceSatang ?? 0;
  const totalSatang = displayedQuote?.totalSatang ?? 0;
  const balanceSatang = session?.user.balanceSatang ?? 0;
  const insufficient =
    Boolean(displayedQuote) && totalSatang > balanceSatang && !uncertain;
  const showHoursError = hours !== "" && !validHours;
  const canQuote =
    open &&
    available &&
    Boolean(machine) &&
    Boolean(sessionUserId) &&
    (selectedPackage !== null || validHours);
  const promotionsClock = promotions?.serverTimeUtc ?? "";
  const controlsLocked = pending || uncertain;

  useEffect(() => {
    if (!open || !machineId || !selectedPackageId || !promotions) return;
    const stillAvailable = promotions.packages.some(
      (rule) => rule.id === selectedPackageId && ruleAppliesToMachine(rule, machineId),
    );
    if (stillAvailable) return;
    const timer = window.setTimeout(() => {
      setSelectedPackageId(null);
      setPlanNotice(
        "แพ็กเกจที่เลือกไม่เปิดให้ซื้อแล้ว ระบบจึงกลับเป็นราคาปกติ กรุณาตรวจสอบยอดก่อนยืนยัน",
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, machineId, selectedPackageId, promotions]);

  // A new plan or duration is a new purchase: never reuse a request id.
  // While an outcome is uncertain the controls are locked so the retry keeps
  // the exact same request id and payload for idempotent recovery.
  useEffect(() => {
    if (!open || uncertain) return;
    const timer = window.setTimeout(() => setRequestId(null), 0);
    return () => window.clearTimeout(timer);
  }, [open, uncertain, selectedPackageId, hours]);

  useEffect(() => {
    if (!canQuote || uncertain || !machineId || !sessionUserId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError("");
      try {
        const pricing = selectedPackageRuleId
          ? {
              kind: "package" as const,
              packageId: selectedPackageRuleId,
              packageRevision: selectedPackageRevision,
            }
          : { kind: "regular" as const, hours: numericHours };
        const result = await fetchRentalQuote(
          machineId,
          pricing,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setQuote(result);
        setQuoteError("");
      } catch (cause) {
        if (controller.signal.aborted) return;
        setQuoteError(
          cause instanceof Error
            ? cause.message
            : "คำนวณราคาไม่สำเร็จ กรุณาลองใหม่",
        );
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    canQuote,
    selectedPackageRuleId,
    selectedPackageRevision,
    numericHours,
    machineId,
    sessionUserId,
    uncertain,
    quoteVersion,
    promotionsClock,
  ]);

  function updateHours(value: string) {
    setHours(value);
    setError("");
  }

  function choosePlan(value: string) {
    if (controlsLocked) return;
    if (value === "regular") {
      setSelectedPackageId(null);
      setPlanNotice("");
    } else if (value.startsWith("package:")) {
      const id = value.slice("package:".length);
      if (eligiblePackages.some((rule) => rule.id === id)) {
        setSelectedPackageId(id);
        setPlanNotice("");
      }
    }
    setError("");
  }

  async function submit() {
    if (!machine || !session || !displayedQuote || pending || !available) return;
    if (!uncertain && (!quoteMatches || quoteLoading || insufficient)) return;
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    setPending(true);
    setError("");
    const pricing =
      displayedQuote.pricing.kind === "regular"
        ? { kind: "regular" as const, hours: displayedQuote.pricing.hours }
        : {
            kind: "package" as const,
            packageId: displayedQuote.pricing.packageId,
            packageRevision: displayedQuote.pricing.packageRevision,
          };
    try {
      const response = await fetch("/api/rentals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          machineId: machine.id,
          requestId: id,
          pricing,
          pricingFingerprint: displayedQuote.pricingFingerprint,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
      };
      if (!response.ok) {
        const message =
          payload.error || "เริ่มการเช่าไม่สำเร็จ กรุณาลองใหม่";
        const unknown =
          response.status >= 500 || payload.code === "controller-unavailable";
        setError(message);
        if (unknown) {
          setUncertain(true);
        } else {
          setRequestId(null);
          setUncertain(false);
          if (
            payload.code === "quote-changed" ||
            payload.code === "package-changed" ||
            payload.code === "package-unavailable"
          ) {
            setQuoteVersion((current) => current + 1);
            void reloadPromotions();
          }
        }
        return;
      }
      setRequestId(null);
      setUncertain(false);
      await refetch();
      toast.success("ชำระเงินแล้ว ไปกดเปิดเครื่องในหน้าเครื่องของฉัน");
      onClose();
      router.push("/my-machines");
    } catch {
      setError(
        "เชื่อมต่อระบบไม่ได้ ผลของรายการอาจยังไม่ชัดเจน กรุณากดยืนยันซ้ำเพื่อตรวจรายการเดิม ระบบจะไม่หักเงินซ้ำ",
      );
      setUncertain(true);
    } finally {
      setPending(false);
    }
  }

  const resetOnClose = () => {
    setHours("1");
    setSelectedPackageId(null);
    setQuote(null);
    setQuoteLoading(false);
    setQuoteError("");
    setQuoteVersion(0);
    setRequestId(null);
    setPending(false);
    setUncertain(false);
    setError("");
    setPlanNotice("");
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && pending) return;
        if (!next) onClose();
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) resetOnClose();
      }}
    >
      <DialogContent
        data-lenis-prevent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl sm:max-w-xl"
        initialFocus={durationRef}
        finalFocus={returnFocusRef}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>เช่าเครื่อง {machine?.name || machine?.id}</DialogTitle>
          <DialogDescription>
            ชำระค่าเช่าจากยอดเงินคงเหลือของคุณ แล้วไปกดปุ่มเปิดเครื่องในหน้าเครื่องของฉัน
          </DialogDescription>
        </DialogHeader>
        {machine && !available ? (
          <Alert variant="destructive" role="alert">
            <AlertTriangle aria-hidden />
            <AlertTitle>ไม่สามารถเช่าเครื่องนี้ได้</AlertTitle>
            <AlertDescription>
              เครื่องนี้ไม่พร้อมให้เช่าแล้ว กรุณาเลือกเครื่องอื่น
            </AlertDescription>
          </Alert>
        ) : null}
        {machine && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
              <dt className="text-muted-foreground">CPU</dt>
              <dd>{formatSpec(machine.cpu)}</dd>
              <dt className="text-muted-foreground">การ์ดจอ</dt>
              <dd>{formatSpec(machine.gpu)}</dd>
              <dt className="text-muted-foreground">แรม</dt>
              <dd>
                {machine.ramBytes > 0
                  ? formatRamBytes(machine.ramBytes)
                  : machine.ram > 0
                    ? `${machine.ram} GB`
                    : formatRamBytes(undefined)}
              </dd>
              <dt className="text-muted-foreground">ราคาปกติ</dt>
              <dd>{formatBalance(priceSatang)} / ชั่วโมง</dd>
            </dl>

            {sessionPending ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="กำลังตรวจสอบบัญชี"
                className="flex flex-col gap-2 rounded-2xl border p-4"
              >
                <span className="sr-only">กำลังตรวจสอบบัญชี</span>
                <span className="h-4 w-32 animate-pulse rounded-full bg-muted" aria-hidden />
                <span className="h-9 w-full animate-pulse rounded-xl bg-muted" aria-hidden />
              </div>
            ) : !session ? (
              <div className="flex flex-col gap-3 rounded-2xl border p-4">
                <p className="text-sm">กรุณาเข้าสู่ระบบก่อนทำการเช่า</p>
                <Button nativeButton={false} render={<Link href="/login" />} className="w-full">
                  เข้าสู่ระบบ / สมัครสมาชิก
                </Button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-4 rounded-2xl bg-muted/50 px-4 py-3 text-sm">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Wallet aria-hidden className="size-4" />
                    ยอดเงินคงเหลือ
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatBalance(balanceSatang)}
                  </span>
                </div>

                {promotionsError ? (
                  <Alert>
                    <AlertTriangle aria-hidden />
                    <AlertTitle>โหลดแพ็กเกจและโปรโมชั่นไม่สำเร็จ</AlertTitle>
                    <AlertDescription>
                      <p>{promotionsError}</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        onClick={() => void reloadPromotions()}
                      >
                        <RefreshCw data-icon="inline-start" />
                        ลองใหม่
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}

                {promotionsLoading && !promotions ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                  >
                    <Spinner />
                    กำลังตรวจสอบแพ็กเกจที่ใช้ได้…
                  </p>
                ) : null}

                {planNotice ? (
                  <Alert>
                    <Info aria-hidden />
                    <AlertDescription>{planNotice}</AlertDescription>
                  </Alert>
                ) : null}

                {eligiblePackages.length > 0 ? (
                  <FieldSet>
                    <FieldLegend variant="label">เลือกแผนการเช่า</FieldLegend>
                    <FieldGroup className="gap-2">
                      <RadioGroup
                        value={activePlan === "package" ? `package:${selectedPackageId}` : "regular"}
                        onValueChange={choosePlan}
                        disabled={controlsLocked}
                        className="flex flex-col gap-2"
                      >
                        <Field
                          orientation="horizontal"
                          className={cn(
                            "items-start rounded-2xl border bg-muted/30 p-3 transition-colors",
                            activePlan === "regular" && "border-primary bg-primary/5",
                          )}
                        >
                          <RadioGroupItem
                            id="rental-plan-regular"
                            value="regular"
                            className="mt-1"
                          />
                          <FieldLabel
                            htmlFor="rental-plan-regular"
                            className="flex min-w-0 flex-1 flex-col items-start gap-1 font-normal"
                          >
                            <span className="flex w-full flex-wrap items-center gap-2">
                              <span className="font-medium">ราคาปกติรายชั่วโมง</span>
                              <span className="font-semibold tabular-nums">
                                {formatBalance(priceSatang)} / ชม.
                              </span>
                              {activeDiscounts.length > 0 ? (
                                <Badge variant="secondary">
                                  ลดสูงสุด {activeDiscounts[0].discountPercent}%
                                </Badge>
                              ) : null}
                            </span>
                            <span className="text-xs font-normal text-muted-foreground">
                              เลือกจำนวนชั่วโมงเอง และเห็นส่วนลดรายชั่วโมงก่อนจ่าย
                            </span>
                          </FieldLabel>
                        </Field>
                        {eligiblePackages.map((rule) => {
                          const value = `package:${rule.id}`;
                          const selected = selectedPackageId === rule.id;
                          return (
                            <Field
                              key={rule.id}
                              orientation="horizontal"
                              className={cn(
                                "items-start rounded-2xl border bg-muted/30 p-3 transition-colors",
                                selected && "border-primary bg-primary/5",
                              )}
                            >
                              <RadioGroupItem
                                id={`rental-plan-${rule.id}`}
                                value={value}
                                className="mt-1"
                              />
                              <FieldLabel
                                htmlFor={`rental-plan-${rule.id}`}
                                className="flex min-w-0 flex-1 flex-col items-start gap-1 font-normal"
                              >
                                <span className="flex w-full flex-wrap items-center gap-2">
                                  <span className="break-words font-medium">
                                    {rule.name}
                                  </span>
                                  <Badge>{rule.hours} ชม.</Badge>
                                  <span className="font-semibold tabular-nums text-primary">
                                    {formatBalance(rule.priceSatang)}
                                  </span>
                                </span>
                                <span className="text-xs font-normal text-muted-foreground">
                                  {formatBalance(
                                    Math.round(rule.priceSatang / rule.hours),
                                  )}{" "}
                                  / ชม. เฉลี่ย · {rentalRefundPolicyLabels[rule.refundPolicy]}
                                </span>
                              </FieldLabel>
                            </Field>
                          );
                        })}
                      </RadioGroup>
                    </FieldGroup>
                  </FieldSet>
                ) : null}

                {activePlan === "regular" ? (
                  <FieldGroup>
                    <Field data-invalid={showHoursError}>
                      <FieldLabel htmlFor="rental-duration">
                        ระยะเวลาเช่า (ชั่วโมง)
                      </FieldLabel>
                      <InputGroup>
                        <InputGroupAddon>
                          <InputGroupButton
                            size="icon-sm"
                            variant="outline"
                            aria-label="ลดเวลาเช่า 1 ชั่วโมง"
                            disabled={
                              controlsLocked || !validHours || numericHours <= 1
                            }
                            onClick={() => updateHours(String(numericHours - 1))}
                          >
                            <Minus />
                          </InputGroupButton>
                        </InputGroupAddon>
                        <InputGroupInput
                          ref={durationRef}
                          id="rental-duration"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={MAX_HOURS}
                          step={1}
                          required
                          value={hours}
                          disabled={controlsLocked}
                          onChange={(event) => updateHours(event.target.value)}
                          onBlur={() => {
                            if (hours === "") updateHours("1");
                          }}
                          aria-invalid={showHoursError}
                          aria-describedby={
                            showHoursError ? "rental-duration-error" : undefined
                          }
                          className="text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        <InputGroupAddon align="inline-end">
                          <InputGroupButton
                            size="icon-sm"
                            variant="default"
                            aria-label="เพิ่มเวลาเช่า 1 ชั่วโมง"
                            disabled={
                              controlsLocked || !validHours || numericHours >= MAX_HOURS
                            }
                            onClick={() =>
                              updateHours(
                                String(validHours ? Math.min(numericHours + 1, MAX_HOURS) : 1),
                              )
                            }
                          >
                            <Plus />
                          </InputGroupButton>
                        </InputGroupAddon>
                      </InputGroup>
                      {showHoursError ? (
                        <FieldError id="rental-duration-error">
                          กรอกจำนวนชั่วโมงเต็ม 1–{MAX_HOURS} ชั่วโมง
                        </FieldError>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          คิดค่าเช่าเป็นชั่วโมงเต็ม เริ่มต้น 1 ชั่วโมง สูงสุด {MAX_HOURS} ชั่วโมง
                        </p>
                      )}
                    </Field>
                  </FieldGroup>
                ) : selectedPackage ? (
                  <div className="flex flex-col gap-2 rounded-2xl border bg-muted/40 p-3 text-sm">
                    <p className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">ระยะเวลาแพ็กเกจ</span>
                      <span className="font-medium">{selectedPackage.hours} ชั่วโมง</span>
                    </p>
                    <p className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">นโยบายคืนเงิน</span>
                      <span className="font-medium">
                        {rentalRefundPolicyLabels[selectedPackage.refundPolicy]}
                      </span>
                    </p>
                    <p className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">ซื้อได้</span>
                      <span className="text-right">
                        {formatDaysMask(selectedPackage.daysMask)}{" "}
                        {formatBangkokMinute(selectedPackage.startMinute)}–
                        {formatBangkokMinute(selectedPackage.endMinute)} น.
                      </span>
                    </p>
                  </div>
                ) : null}

                {quoteError ? (
                  <Alert variant="destructive" role="alert">
                    <AlertTriangle aria-hidden />
                    <AlertTitle>คำนวณราคาไม่สำเร็จ</AlertTitle>
                    <AlertDescription>
                      <p>{quoteError}</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        disabled={pending}
                        onClick={() => setQuoteVersion((current) => current + 1)}
                      >
                        <RefreshCw data-icon="inline-start" />
                        คำนวณใหม่
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}

                {!displayedQuote && !quoteError && canQuote ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 rounded-2xl border p-3 text-sm text-muted-foreground"
                  >
                    <Spinner />
                    กำลังคำนวณราคาและส่วนลด…
                  </div>
                ) : null}

                {displayedQuote ? <QuoteBreakdown quote={displayedQuote} /> : null}

                {uncertain ? (
                  <Alert>
                    <AlertTriangle aria-hidden />
                    <AlertTitle>ยังไม่ทราบผลของรายการเดิม</AlertTitle>
                    <AlertDescription>
                      กดปุ่มด้านล่างอีกครั้งเพื่อตรวจรายการเดิมด้วยรหัสคำขอเดิม
                      ระบบจะไม่หักเงินซ้ำ אםรายการถูกสร้างไปแล้ว
                      หรือตรวจสอบที่หน้าประวัติการเช่าก่อนปิดหน้าต่างนี้
                    </AlertDescription>
                  </Alert>
                ) : null}

                {insufficient ? (
                  <Alert variant="destructive">
                    <AlertTriangle aria-hidden />
                    <AlertTitle>ยอดเงินไม่เพียงพอ</AlertTitle>
                    <AlertDescription>
                      ต้องการ {formatBalance(totalSatang)} แต่คงเหลือ{" "}
                      {formatBalance(balanceSatang)} กรุณาเติมเงินก่อนเช่า
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        nativeButton={false}
                        render={<Link href="/topup" />}
                      >
                        <Wallet data-icon="inline-start" />
                        ไปหน้าเติมเงิน
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}

                {error ? (
                  <Alert variant="destructive" role="alert">
                    <AlertTriangle aria-hidden />
                    <AlertTitle>เริ่มการเช่าไม่สำเร็จ</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}

                <Button
                  disabled={
                    pending ||
                    !displayedQuote ||
                    !available ||
                    (uncertain
                      ? false
                      : !quoteMatches || quoteLoading || insufficient)
                  }
                  onClick={() => void submit()}
                  className="w-full"
                >
                  {pending ? <Spinner data-icon="inline-start" /> : null}
                  {pending
                    ? "กำลังดำเนินการ…"
                    : uncertain
                      ? "ตรวจสอบรายการเดิมอีกครั้ง"
                      : "ยืนยันการเช่า"}
                </Button>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  เมื่อสิ้นสุดการเช่าก่อนกำหนด ระบบจะคืนเงินตามเวลาที่ไม่ได้ใช้ตามเงื่อนไขของแผนที่เลือก
                  · ส่วนลดคิดจากเวลาที่ชำระเงิน
                </p>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
