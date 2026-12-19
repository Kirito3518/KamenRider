"use client";

import { useState, type FormEvent } from "react";
import { Calculator, Save, TicketPercent } from "lucide-react";
import toast from "react-hot-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DaySelector,
  MachineScopePicker,
  PreviewDiscountPrice,
  PromotionPreviewCard,
  StepHeading,
  TimeWindowEditor,
  type MachineScopeValue,
} from "@/components/admin/promotions/promotion-form-controls";
import {
  createDiscount,
  promotionErrorMessage,
  updateDiscount,
} from "@/components/admin/promotions/promotion-api";
import { formatBalance } from "@/lib/money";
import type { Machine } from "@/lib/machine-contracts";
import {
  RENTAL_DISCOUNT_PERCENT_PRESETS,
  formatBangkokMinute,
  formatDaysMask,
  formatWeeklyWindow,
  type RentalDiscountInput,
  type RentalDiscountRule,
} from "@/lib/rental-promotion-types";

export type DiscountTemplate = {
  name: string;
  daysMask: number;
  startMinute: number;
  endMinute: number;
  discountPercent: number;
};

type FieldErrors = {
  daysMask?: string;
  time?: string;
  percent?: string;
  machines?: string;
  name?: string;
};

function defaultDiscountName(
  daysMask: number,
  startMinute: number,
  endMinute: number,
  percent: number,
) {
  return `${formatDaysMask(daysMask)} ${formatBangkokMinute(startMinute)}–${formatBangkokMinute(endMinute)} ลด ${percent}%`;
}

export function DiscountPromotionDialog({
  open,
  initial,
  template,
  machines,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  initial?: RentalDiscountRule | null;
  template?: DiscountTemplate | null;
  machines: Machine[];
  onOpenChange: (open: boolean) => void;
  onSaved: (rule: RentalDiscountRule) => void;
}) {
  const [name, setName] = useState(initial?.name ?? template?.name ?? "");
  const [daysMask, setDaysMask] = useState(
    initial?.daysMask ?? template?.daysMask ?? 127,
  );
  const [startMinute, setStartMinute] = useState(
    initial?.startMinute ?? template?.startMinute ?? 360,
  );
  const [endMinute, setEndMinute] = useState(
    initial?.endMinute ?? template?.endMinute ?? 720,
  );
  const [percent, setPercent] = useState(
    String(initial?.discountPercent ?? template?.discountPercent ?? 20),
  );
  const [scope, setScope] = useState<MachineScopeValue>({
    allMachines: initial?.allMachines ?? true,
    machineIds: (initial?.machineIds ?? []).filter((id) =>
      machines.some((machine) => machine.machineId === id),
    ),
  });
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const numericPercent = Number(percent);
  const validPercent =
    Number.isSafeInteger(numericPercent) &&
    numericPercent >= 1 &&
    numericPercent <= 99;
  const validTime = endMinute > startMinute;
  const previewPercent = validPercent ? numericPercent : 20;
  const previewMachine =
    (scope.allMachines
      ? machines.find((machine) => machine.canRent && !machine.deletedAtUtc)
      : machines.find(
          (machine) =>
            scope.machineIds.includes(machine.machineId) && !machine.deletedAtUtc,
        )) ??
    machines.find((machine) => machine.canRent && !machine.deletedAtUtc) ??
    machines[0] ??
    null;
  const defaultName = defaultDiscountName(
    daysMask,
    startMinute,
    endMinute,
    previewPercent,
  );

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (daysMask === 0) next.daysMask = "กรุณาเลือกอย่างน้อย 1 วัน";
    if (!validTime) next.time = "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม และไม่ข้ามเที่ยงคืน";
    if (!validPercent) next.percent = "กรุณากรอกส่วนลดเป็นจำนวนเต็ม 1–99%";
    if (!scope.allMachines && scope.machineIds.length === 0)
      next.machines = "กรุณาเลือกอย่างน้อย 1 เครื่อง หรือเปลี่ยนเป็นทุกเครื่อง";
    if (name.trim().length > 80)
      next.name = "ชื่อโปรโมชั่นต้องไม่เกิน 80 ตัวอักษร";
    return next;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const nextErrors = validate();
    setErrors(nextErrors);
    setFormError("");
    if (Object.keys(nextErrors).length > 0) return;

    const input: RentalDiscountInput = {
      name: name.trim() || defaultName,
      daysMask,
      startMinute,
      endMinute,
      discountPercent: numericPercent,
      allMachines: scope.allMachines,
      machineIds: scope.allMachines ? [] : scope.machineIds,
      enabled,
    };
    setSaving(true);
    try {
      const saved = initial
        ? await updateDiscount(initial.id, input)
        : await createDiscount(input);
      toast.success(initial ? "บันทึกส่วนลดรายชั่วโมงแล้ว" : "เพิ่มส่วนลดรายชั่วโมงแล้ว");
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      const message = promotionErrorMessage(error);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-3xl sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <TicketPercent aria-hidden className="size-5 text-primary" />
            {initial ? "แก้ไขส่วนลดรายชั่วโมง" : "เพิ่มส่วนลดรายชั่วโมง"}
          </DialogTitle>
          <DialogDescription>
            ลดเฉพาะช่วงเวลาที่ลูกค้าซื้อ · ลูกค้าเห็นเป็นรายชั่วโมงก่อนจ่าย ·
            ใช้เวลาไทย
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          {formError ? (
            <Alert variant="destructive" role="alert">
              <AlertTitle>บันทึกไม่สำเร็จ</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-6">
              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={1}
                  title="ชื่อและวันที่ใช้ได้"
                  description="เลือกวันในสัปดาห์ที่ส่วนลดทำงานซ้ำทุกสัปดาห์"
                />
                <FieldGroup className="gap-4">
                  <Field data-invalid={Boolean(errors.name)}>
                    <FieldLabel htmlFor="discount-name">ชื่อโปรโมชั่น</FieldLabel>
                    <Input
                      id="discount-name"
                      value={name}
                      maxLength={80}
                      placeholder={defaultName}
                      aria-invalid={Boolean(errors.name)}
                      disabled={saving}
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                    {errors.name ? (
                      <FieldError>{errors.name}</FieldError>
                    ) : null}
                  </Field>
                  <DaySelector
                    daysMask={daysMask}
                    onChange={(mask) => {
                      setDaysMask(mask);
                      setErrors((current) => ({ ...current, daysMask: undefined }));
                    }}
                    disabled={saving}
                  />
                  {errors.daysMask ? (
                    <FieldError>{errors.daysMask}</FieldError>
                  ) : null}
                </FieldGroup>
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={2}
                  title="ช่วงเวลาที่ลด"
                  description="เลือกได้ทั้งวันหรือกำหนดช่วงเวลาในวันเดียว"
                />
                <TimeWindowEditor
                  startMinute={startMinute}
                  endMinute={endMinute}
                  onChange={(next) => {
                    setStartMinute(next.startMinute);
                    setEndMinute(next.endMinute);
                    setErrors((current) => ({ ...current, time: undefined }));
                  }}
                  disabled={saving}
                />
                {errors.time ? <FieldError>{errors.time}</FieldError> : null}
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={3}
                  title="ส่วนลดกี่เปอร์เซ็นต์"
                  description="ถ้ามีหลายโปรโมชั่นทับกัน ระบบใช้ส่วนลดสูงสุดโดยไม่สะสม"
                />
                <FieldGroup className="gap-3">
                  <ToggleGroup
                    aria-label="เลือกเปอร์เซ็นต์ส่วนลด"
                    className="flex flex-wrap gap-2"
                    value={
                      validPercent &&
                      RENTAL_DISCOUNT_PERCENT_PRESETS.includes(
                        numericPercent as (typeof RENTAL_DISCOUNT_PERCENT_PRESETS)[number],
                      )
                        ? [String(numericPercent)]
                        : []
                    }
                    onValueChange={(values) => {
                      if (values[0]) {
                        setPercent(values[0]);
                        setErrors((current) => ({
                          ...current,
                          percent: undefined,
                        }));
                      }
                    }}
                    disabled={saving}
                  >
                    {RENTAL_DISCOUNT_PERCENT_PRESETS.map((value) => (
                      <ToggleGroupItem
                        key={value}
                        value={String(value)}
                        className="min-w-16 rounded-full"
                      >
                        {value}%
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <Field data-invalid={Boolean(errors.percent)}>
                    <FieldLabel htmlFor="discount-percent">
                      หรือกรอกเอง (%)
                    </FieldLabel>
                    <Input
                      id="discount-percent"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={99}
                      step={1}
                      value={percent}
                      aria-invalid={Boolean(errors.percent)}
                      disabled={saving}
                      onChange={(event) => {
                        setPercent(event.currentTarget.value);
                        setErrors((current) => ({
                          ...current,
                          percent: undefined,
                        }));
                      }}
                      className="max-w-32"
                    />
                    {errors.percent ? (
                      <FieldError>{errors.percent}</FieldError>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        จำนวนเต็ม 1–99% ของราคาปกติรายชั่วโมง
                      </p>
                    )}
                  </Field>
                </FieldGroup>
              </section>

              <section className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
                <StepHeading
                  step={4}
                  title="ใช้กับเครื่องไหน"
                  description="เลือกใช้ได้ทุกเครื่องหรือเฉพาะเครื่อง"
                />
                <MachineScopePicker
                  machines={machines}
                  value={scope}
                  idPrefix="discount"
                  onChange={(next) => {
                    setScope(next);
                    setErrors((current) => ({
                      ...current,
                      machines: undefined,
                    }));
                  }}
                  disabled={saving}
                />
                {errors.machines ? (
                  <FieldError>{errors.machines}</FieldError>
                ) : null}
              </section>

              <section className="rounded-2xl border bg-card p-4">
                <Field orientation="horizontal" className="items-center">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <FieldLabel htmlFor="discount-enabled">
                      เปิดใช้งานทันที
                    </FieldLabel>
                    <p className="text-xs text-muted-foreground">
                      ปิดไว้เพื่อร่างก่อนได้; เปิดแล้วลูกค้าเห็นทันทีเมื่อถึงวันและเวลา
                    </p>
                  </div>
                  <Switch
                    id="discount-enabled"
                    checked={enabled}
                    disabled={saving}
                    onCheckedChange={setEnabled}
                  />
                </Field>
              </section>
            </div>

            <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0">
              <PromotionPreviewCard
                title={
                  name.trim() ||
                  defaultName
                }
                subtitle="ตัวอย่างการ์ดเครื่องเมื่อถึงช่วงเวลาที่ลด · ราคาจริงขึ้นกับเครื่องและเวลาที่ซื้อ"
                machine={previewMachine}
                badges={
                  <>
                    <Badge>ลด {previewPercent}%</Badge>
                    <Badge variant="outline">
                      {formatWeeklyWindow(daysMask, startMinute, endMinute)}
                    </Badge>
                  </>
                }
                priceLine={
                  previewMachine && validPercent ? (
                    <PreviewDiscountPrice
                      regularSatang={previewMachine.hourlyPriceMinorUnits}
                      percent={previewPercent}
                      suffix="/ ชม."
                    />
                  ) : (
                    "—"
                  )
                }
                originalPrice={
                  previewMachine
                    ? `${formatBalance(previewMachine.hourlyPriceMinorUnits)} / ชม.`
                    : undefined
                }
              >
                <div className="flex flex-col gap-1.5 rounded-2xl border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="flex items-center gap-1.5 font-medium text-foreground">
                    <Calculator aria-hidden className="size-3.5" />
                    วิธีคิดเงิน
                  </p>
                  <p>
                    ลดเฉพาะชั่วโมงที่อยู่ในช่วงเวลานี้ · ชั่วโมงอื่นจ่ายราคาปกติ ·
                    ส่วนลดคิดตามสัดส่วนเวลาที่อยู่ในช่วงและปัดเป็นสตางค์
                  </p>
                  <p>
                    ตัวอย่าง: ราคาปกติ{" "}
                    {previewMachine
                      ? formatBalance(previewMachine.hourlyPriceMinorUnits)
                      : "฿—"}
                    /ชม. ลด {previewPercent}% เหลือ{" "}
                    {previewMachine
                      ? formatBalance(
                          Math.round(
                            (previewMachine.hourlyPriceMinorUnits *
                              (100 - previewPercent)) /
                              100,
                          ),
                        )
                      : "฿—"}
                    /ชม.
                  </p>
                </div>
              </PromotionPreviewCard>
            </aside>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              ยกเลิก
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {saving ? "กำลังบันทึก…" : "บันทึก"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
