import { useEffect, useState } from "react";
import { ArrowUpRight, Cpu, Gpu, MemoryStick, Monitor } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatBalance } from "@/lib/money";
import { formatRamBytes, formatSpec } from "@/lib/machine-specs";
import {
  formatCountdown,
  machineStatusLabels,
  rentalStatusTone,
  type RentalMachine,
} from "@/lib/rental-machines";

function MachineCover({ machine }: { machine: RentalMachine }) {
  const [failed, setFailed] = useState(false);
  const imageUrl = machine.imageUrl ?? null;
  return (
    <div className="-mt-(--card-spacing) aspect-square w-full shrink-0 overflow-hidden bg-muted/40">
      {imageUrl && !failed ? (
        // Admin-set display image; the container is a fixed 1:1 square and the
        // image is center-cropped (object-cover), never stretched or squeezed.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={imageUrl}
          src={imageUrl}
          alt={`รูปเครื่อง ${machine.name || machine.id}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="flex size-full items-center justify-center">
          <Monitor aria-hidden className="size-10 text-muted-foreground/60" strokeWidth={1.4} />
        </div>
      )}
    </div>
  );
}

/**
 * Live remaining-lease ticker for a busy machine. Uses the server clock offset
 * from the machines stream so an off-by-minutes browser clock cannot lie.
 */
function BusyCountdown({
  expiresAtUtc,
  clockOffsetMs,
}: {
  expiresAtUtc: string;
  clockOffsetMs: number;
}) {
  const [remainingMs, setRemainingMs] = useState(() =>
    new Date(expiresAtUtc).getTime() - (Date.now() + clockOffsetMs),
  );
  useEffect(() => {
    const remaining = () =>
      new Date(expiresAtUtc).getTime() - (Date.now() + clockOffsetMs);
    // Expired on mount: the stream refresh will replace the card shortly.
    if (remaining() <= 0) return;
    const timer = window.setInterval(() => {
      const ms = remaining();
      setRemainingMs(ms);
      if (ms <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAtUtc, clockOffsetMs]);
  if (remainingMs <= 0) return <>{machineStatusLabels.busy}</>;
  return (
    <>
      {machineStatusLabels.busy}
      <span aria-hidden className="tabular-nums">
        {" "}· เหลือ {formatCountdown(remainingMs)}
      </span>
    </>
  );
}

export function MachineCard({
  machine,
  clockOffsetMs = 0,
  promotionBadges = [],
  onSelect,
}: {
  machine: RentalMachine;
  /** Server-minus-local clock (ms) from the live stream; keeps countdowns true. */
  clockOffsetMs?: number;
  /** Active promotion labels that apply to this machine right now. */
  promotionBadges?: string[];
  onSelect: (machine: RentalMachine, trigger: HTMLButtonElement) => void;
}) {
  const available = machine.status === "available";
  const busy = machine.status === "busy";
  const displayName = machine.name || machine.id;
  const ramLabel =
    machine.ramBytes > 0
      ? formatRamBytes(machine.ramBytes)
      : machine.ram > 0
        ? `${machine.ram} GB`
        : formatRamBytes(undefined);
  const statusLabel = machineStatusLabels[machine.status];

  return (
    <Card
      size="sm"
      className="gap-5 rounded-3xl shadow-none"
      data-machine-id={machine.id}
    >
      <MachineCover machine={machine} />
      <CardHeader className="gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Monitor className="size-5" strokeWidth={1.7} />
          </span>
          <Badge variant={rentalStatusTone(machine.status)}>
            <span className="size-1.5 rounded-full bg-current" />
            {statusLabel}
          </Badge>
        </div>
        <CardTitle>
          <h2>{displayName}</h2>
        </CardTitle>
        {promotionBadges.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {promotionBadges.map((label) => (
              <Badge key={label} variant="secondary" className="max-w-full">
                {label}
              </Badge>
            ))}
          </div>
        ) : null}
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-2.5 text-xs sm:text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <Cpu aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <dt className="shrink-0 text-muted-foreground">CPU</dt>
            <dd className="ml-auto min-w-0 truncate text-right" title={formatSpec(machine.cpu)}>
              {formatSpec(machine.cpu)}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Gpu aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <dt className="shrink-0 text-muted-foreground">การ์ดจอ</dt>
            <dd className="ml-auto min-w-0 truncate text-right" title={formatSpec(machine.gpu)}>
              {formatSpec(machine.gpu)}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <MemoryStick aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <dt className="shrink-0 text-muted-foreground">แรม</dt>
            <dd className="ml-auto min-w-0 truncate text-right tabular-nums">{ramLabel}</dd>
          </div>
        </dl>
      </CardContent>
      <CardFooter className="mt-auto flex flex-col items-stretch gap-3">
        <p>
          <span className="text-2xl font-bold tracking-tight text-primary">
            {formatBalance(machine.priceSatang)}
          </span>
          <span className="ml-1 text-xs text-muted-foreground">/ ชั่วโมง</span>
        </p>
        <Button
          className={cn("w-full", busy && "border-status-busy/40 text-status-busy")}
          variant="outline"
          disabled={!available}
          onClick={(event) => onSelect(machine, event.currentTarget)}
          aria-label={
            available
              ? `เลือกเช่าเครื่อง ${displayName}`
              : `${displayName} ${statusLabel}`
          }
        >
          {available ? (
            "เลือกเครื่องนี้"
          ) : busy && machine.leaseExpiresAtUtc ? (
            <BusyCountdown
              expiresAtUtc={machine.leaseExpiresAtUtc}
              clockOffsetMs={clockOffsetMs}
            />
          ) : (
            statusLabel
          )}
          {available && <ArrowUpRight data-icon="inline-end" />}
        </Button>
      </CardFooter>
    </Card>
  );
}
