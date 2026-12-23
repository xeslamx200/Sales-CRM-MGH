"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CirclePause, CirclePlay } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { setSoftwareProjectStatus } from "@/actions/software";
import { SOFTWARE_STATUSES, STOP_REASON_MAX, isStopped, type SoftwareStatus, type StopStatus } from "@/lib/software.ts";
import { cn } from "@/lib/utils";

/** Stop a project (on hold or canceled, with a reason) or resume a stopped one. Shown to the software team and company admins only. */
export function StopProjectDialog({ projectId, status }: { projectId: string; status: SoftwareStatus }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<StopStatus>("on_hold");
  const [reason, setReason] = useState("");
  const [resumeTo, setResumeTo] = useState<SoftwareStatus>("in_progress");
  const [saving, start] = useTransition();
  const stopped = isStopped(status);
  const s = t.software.stop;

  const submit = () => start(async () => {
    const res = await setSoftwareProjectStatus(stopped ? { id: projectId, status: resumeTo, reason: "" } : { id: projectId, status: kind, reason });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(stopped ? s.resumed : s.stopped);
    setOpen(false); setReason("");
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {stopped
          ? <Button variant="outline" data-testid="software-resume"><CirclePlay />{s.resume}</Button>
          : <Button variant="outline" className="text-destructive hover:text-destructive" data-testid="software-stop"><CirclePause />{s.stopProject}</Button>}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{stopped ? s.resumeTitle : s.title}</DialogTitle>
          <DialogDescription>{stopped ? s.resumeHint : s.hint}</DialogDescription>
        </DialogHeader>
        {stopped ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sw-resume">{s.resumeTo}</Label>
            <Select value={resumeTo} onValueChange={(v) => setResumeTo(v as SoftwareStatus)} disabled={saving}>
              <SelectTrigger id="sw-resume" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{SOFTWARE_STATUSES.filter((x) => !isStopped(x)).map((x) => <SelectItem key={x} value={x}>{t.software.statuses[x]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium">{s.kind}</legend>
              {(["on_hold", "canceled"] as const).map((k) => (
                <label key={k} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm", kind === k && "border-primary bg-primary/5")}>
                  <input type="radio" name="sw-stop-kind" value={k} checked={kind === k} onChange={() => setKind(k)} disabled={saving} className="accent-primary" />
                  {k === "on_hold" ? s.onHold : s.canceled}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sw-stop-reason">{s.reason}</Label>
              <Textarea id="sw-stop-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={4} maxLength={STOP_REASON_MAX} dir="auto" placeholder={s.reasonPlaceholder} disabled={saving} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button onClick={submit} disabled={saving || (!stopped && reason.trim() === "")} variant={stopped ? "default" : "destructive"}>
            {saving ? t.common.saving : stopped ? s.resumeConfirm : s.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
