"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge, type Tone } from "@/components/app/status-badge";
import { ConfirmDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { deleteSoftwareMeeting, saveSoftwareMeeting } from "@/actions/software";
import { utcToZonedLocal } from "@/lib/dates/zoned.ts";
import { formatDateTime } from "@/lib/format.ts";
import { MEETING_STATUSES, MEETING_ZONES, type MeetingStatus } from "@/lib/software.ts";

export type MeetingRow = { id: string; startsAt: string; clientTz: string; title: string | null; note: string | null; status: MeetingStatus };
const TONE: Record<MeetingStatus, Tone> = { planned: "info", done: "success", canceled: "neutral" };
const EGYPT = "Africa/Cairo";

/** The project's meetings: each shown in Egypt's time and in the client's time. Sales add and edit them, the software team reads them. */
export function MeetingsPanel({ projectId, meetings }: { projectId: string; meetings: MeetingRow[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const zoneName = (tz: string) => { const z = MEETING_ZONES.find((m) => m.tz === tz); return z ? z[locale] : tz; };
  const statusLabel: Record<MeetingStatus, string> = { planned: t.software.mPlanned, done: t.software.mDone, canceled: t.software.mCanceled };
  return (
    <div className="flex flex-col gap-3" data-testid="software-meetings">
      {meetings.length === 0 ? <p className="text-sm text-muted-foreground">{t.software.noMeetings}</p> : (
        <ul className="divide-y rounded-lg border">
          {meetings.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start gap-3 px-3 py-2 text-sm">
              <CalendarClock className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="font-medium" dir="auto">{m.title || t.software.meetings}</p>
                <p className="text-xs text-muted-foreground"><bdi>{t.software.egyptTime}: {formatDateTime(m.startsAt, EGYPT, locale)}</bdi></p>
                <p className="text-xs text-muted-foreground"><bdi>{t.software.clientTime} ({zoneName(m.clientTz)}): {formatDateTime(m.startsAt, m.clientTz, locale)}</bdi></p>
                {m.note && <p className="mt-1 whitespace-pre-wrap text-xs" dir="auto">{m.note}</p>}
              </div>
              <StatusBadge tone={TONE[m.status]}>{statusLabel[m.status]}</StatusBadge>
              <MeetingDialog projectId={projectId} meeting={m} trigger={<Button size="icon-sm" variant="ghost" aria-label={t.software.editMeeting}><Pencil /></Button>} onDone={() => router.refresh()} />
              <ConfirmDialog
                trigger={<Button size="icon-sm" variant="ghost" aria-label={t.common.delete}><Trash2 /></Button>}
                title={t.software.meetingDeleteTitle} confirmLabel={t.common.delete} destructive successMessage={t.common.saved}
                onConfirm={() => deleteSoftwareMeeting({ id: m.id, projectId })}
              />
            </li>
          ))}
        </ul>
      )}
      <div><MeetingDialog projectId={projectId} trigger={<Button variant="outline" size="sm"><Plus />{t.software.addMeeting}</Button>} onDone={() => router.refresh()} /></div>
    </div>
  );
}

function MeetingDialog({ projectId, meeting, trigger, onDone }: { projectId: string; meeting?: MeetingRow; trigger: React.ReactNode; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{meeting ? t.software.editMeeting : t.software.addMeeting}</DialogTitle></DialogHeader>
        {open && <MeetingForm projectId={projectId} meeting={meeting} onSaved={() => { setOpen(false); onDone(); }} />}
      </DialogContent>
    </Dialog>
  );
}

function MeetingForm({ projectId, meeting, onSaved }: { projectId: string; meeting?: MeetingRow; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const [clientTz, setClientTz] = useState(meeting?.clientTz ?? "Asia/Qatar");
  const [enteredIn, setEnteredIn] = useState(EGYPT);
  const [local, setLocal] = useState(meeting ? utcToZonedLocal(meeting.startsAt, EGYPT) : "");
  const [title, setTitle] = useState(meeting?.title ?? "");
  const [note, setNote] = useState(meeting?.note ?? "");
  const [status, setStatus] = useState<MeetingStatus>(meeting?.status ?? "planned");
  const [pending, start] = useTransition();
  const zones = MEETING_ZONES.map((z) => ({ value: z.tz, label: z[locale] }));
  const save = () => start(async () => {
    const res = await saveSoftwareMeeting({ id: meeting?.id ?? null, projectId, local, enteredIn, clientTz, title, note, status });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(t.common.saved);
    onSaved();
  });
  const sel = (id: string, value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <Select value={value} onValueChange={set} disabled={pending}>
      <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="mt-title">{t.software.meetingTitle}</Label>
          <Input id="mt-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} dir="auto" disabled={pending} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mt-when">{t.software.meetingWhen}</Label>
          <Input id="mt-when" type="datetime-local" value={local} onChange={(e) => setLocal(e.target.value)} dir="ltr" disabled={pending} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mt-in">{t.software.meetingEnteredIn}</Label>
          {sel("mt-in", enteredIn, setEnteredIn, zones)}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mt-client">{t.software.clientZone}</Label>
          {sel("mt-client", clientTz, setClientTz, zones)}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mt-status">{t.software.meetingStatus}</Label>
          {sel("mt-status", status, (v) => setStatus(v as MeetingStatus), MEETING_STATUSES.map((s) => ({ value: s, label: s === "planned" ? t.software.mPlanned : s === "done" ? t.software.mDone : t.software.mCanceled })))}
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="mt-note">{t.software.meetingNote}</Label>
          <Textarea id="mt-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} dir="auto" disabled={pending} />
        </div>
      </div>
      <DialogFooter><Button onClick={save} disabled={pending || local === ""}>{pending ? t.common.saving : t.common.save}</Button></DialogFooter>
    </>
  );
}
