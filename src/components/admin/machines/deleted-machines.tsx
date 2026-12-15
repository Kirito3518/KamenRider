"use client";

import { useState } from "react";
import { ChevronDown, History, RotateCcw } from "lucide-react";
import { AdminCard } from "@/components/admin/admin-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { formatLocalDateTime } from "@/lib/machine-specs";
import type { Machine } from "@/lib/machine-contracts";

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/**
 * Deleted (retired) machines stay recoverable: the row is only flagged, so rental history, payments
 * and audits remain intact. Restoring clears the flag and the Agent may sync again.
 */
export function DeletedMachines({
  machines,
  loading,
  onLoad,
  onRestore,
}: {
  machines: Machine[] | null;
  loading: boolean;
  onLoad: () => void;
  onRestore: (machine: Machine) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Machine | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState("");

  const deleted = machines ?? [];

  async function restore() {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    setRestoreError("");
    try {
      await onRestore(restoreTarget);
      setRestoreTarget(null);
    } catch (cause) {
      setRestoreError(errorMessage(cause, "กู้คืนเครื่องไม่สำเร็จ"));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <AdminCard className="gap-0 py-0">
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && machines === null) onLoad();
        }}
      >
        <CollapsibleTrigger
          aria-label={`เครื่องที่ลบแล้ว ${deleted.length} เครื่อง`}
          className="group flex w-full items-start justify-between gap-4 rounded-2xl px-(--card-spacing) py-(--card-spacing) text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <span className="flex min-w-0 items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <History aria-hidden className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-heading text-base font-medium">เครื่องที่ลบแล้ว</span>
                {loading || machines === null ? (
                  <Skeleton className="h-5 w-8 rounded-3xl" />
                ) : (
                  <Badge variant="outline">{deleted.length}</Badge>
                )}
              </span>
              <span className="text-sm text-muted-foreground">
                ซ่อนจากหน้าเช่าและ PC Control แล้ว แต่ยังเก็บประวัติการเช่าและการเงินไว้ — กู้คืนได้จากที่นี่
              </span>
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-1">
          <div className="flex flex-col gap-2 px-(--card-spacing) pb-(--card-spacing)">
            {loading || machines === null ? (
              <>
                <Skeleton className="h-16 w-full rounded-2xl" />
                <Skeleton className="h-16 w-full rounded-2xl" />
              </>
            ) : deleted.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">
                ยังไม่มีเครื่องที่ลบแล้ว — เครื่องที่ลบจะปรากฏที่นี่และกู้คืนได้
              </p>
            ) : (
              <ul aria-label="รายการเครื่องที่ลบแล้ว" className="flex flex-col gap-2">
                {deleted.map((machine) => (
                  <li
                    key={machine.machineId}
                    className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 p-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col">
                      <p className="truncate font-medium">
                        {machine.displayName || machine.machineId}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {machine.machineId}
                        {machine.hostname ? ` · ${machine.hostname}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        ลบเมื่อ {formatLocalDateTime(machine.deletedAtUtc)}
                        {machine.deletedBy ? ` · โดย ${machine.deletedBy}` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`กู้คืนเครื่อง ${machine.machineId}`}
                      onClick={() => {
                        setRestoreError("");
                        setRestoreTarget(machine);
                      }}
                    >
                      <RotateCcw data-icon="inline-start" />
                      กู้คืน
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>

      <AlertDialog
        open={restoreTarget !== null}
        onOpenChange={(next) => {
          if (!restoring) setRestoreTarget(next ? restoreTarget : null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>กู้คืนเครื่อง</AlertDialogTitle>
            <AlertDialogDescription>
              กู้คืน {restoreTarget?.displayName || restoreTarget?.machineId} กลับเข้าสู่ระบบ?
              เครื่องจะกลับไปที่รายการเช่าและ PC Control พร้อมการตั้งค่าและการอนุมัติเดิม
              และ Agent จะซิงก์ได้อีกครั้งเมื่อเครื่องออนไลน์
            </AlertDialogDescription>
          </AlertDialogHeader>
          {restoreError ? (
            <Alert variant="destructive">
              <AlertTitle>กู้คืนเครื่องไม่สำเร็จ</AlertTitle>
              <AlertDescription>{restoreError}</AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restoring}>ไม่ใช่ตอนนี้</AlertDialogCancel>
            <AlertDialogAction disabled={restoring} onClick={() => void restore()}>
              {restoring ? <Spinner data-icon="inline-start" /> : null}
              กู้คืน
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminCard>
  );
}
