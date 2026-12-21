"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { saveSoftwareProject } from "@/actions/software";
import { SOFTWARE_STATUSES, type SoftwareStatus } from "@/lib/software.ts";

export type Person = { id: string; name: string; companyId: string };
export type EditableProject = {
  id: string; companyId: string; clientName: string; website: string; staffCount: number | null; whatsappNumbers: number; instagramAccounts: number;
  messengerPages: number; otherChannels: string; requirements: string; status: SoftwareStatus; ownerId: string | null;
};
const NONE = "__none__";

/** Create or edit a project's client details: fixed fields (company, site, staff, channels, requirements, status, sales owner). */
export function ProjectDialog({ companies, people, project, trigger, onSaved }: {
  companies: { value: string; label: string }[]; people: Person[]; project?: EditableProject; trigger: React.ReactNode; onSaved?: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-2xl" data-testid="software-project-dialog">
        <DialogHeader>
          <DialogTitle>{project ? t.software.editProject : t.software.newProject}</DialogTitle>
          <DialogDescription>{t.software.hint}</DialogDescription>
        </DialogHeader>
        {open && <Form companies={companies} people={people} project={project} onDone={(id) => { setOpen(false); onSaved?.(id); }} />}
      </DialogContent>
    </Dialog>
  );
}

const numOrNull = (v: string): number | null => (v.trim() === "" ? null : Math.max(0, Math.trunc(Number(v)) || 0));
const num = (v: string): number => numOrNull(v) ?? 0;

function Form({ companies, people, project, onDone }: { companies: { value: string; label: string }[]; people: Person[]; project?: EditableProject; onDone: (id: string) => void }) {
  const { t } = useI18n();
  const [companyId, setCompanyId] = useState(project?.companyId ?? companies[0]?.value ?? "");
  const [clientName, setClientName] = useState(project?.clientName ?? "");
  const [website, setWebsite] = useState(project?.website ?? "");
  const [staff, setStaff] = useState(project?.staffCount == null ? "" : String(project.staffCount));
  const [wa, setWa] = useState(String(project?.whatsappNumbers ?? 0));
  const [ig, setIg] = useState(String(project?.instagramAccounts ?? 0));
  const [ms, setMs] = useState(String(project?.messengerPages ?? 0));
  const [other, setOther] = useState(project?.otherChannels ?? "");
  const [requirements, setRequirements] = useState(project?.requirements ?? "");
  const [status, setStatus] = useState<SoftwareStatus>(project?.status ?? "new");
  const [ownerId, setOwnerId] = useState<string>(project?.ownerId ?? NONE);
  const [saving, start] = useTransition();
  const owners = people.filter((p) => p.companyId === companyId);

  const save = () => start(async () => {
    const res = await saveSoftwareProject({
      id: project?.id ?? null, companyId, clientName, website, staffCount: numOrNull(staff), whatsappNumbers: num(wa), instagramAccounts: num(ig),
      messengerPages: num(ms), otherChannels: other, requirements, status, ownerId: ownerId === NONE ? null : ownerId,
    });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(t.common.saved);
    onDone(res.data.id);
  });

  const numField = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={0} inputMode="numeric" value={value} onChange={(e) => set(e.target.value)} disabled={saving} className="tabular-nums" />
    </div>
  );
  return (
    <>
      <div className="grid max-h-[70vh] gap-3 overflow-y-auto pe-1 sm:grid-cols-2">
        {companies.length > 1 && !project && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="sw-company">{t.common.company}</Label>
            <Select value={companyId} onValueChange={(v) => { setCompanyId(v); setOwnerId(NONE); }}>
              <SelectTrigger id="sw-company" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{companies.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-name">{t.software.clientName}</Label>
          <Input id="sw-name" value={clientName} onChange={(e) => setClientName(e.target.value)} maxLength={200} dir="auto" disabled={saving} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-site">{t.software.website}</Label>
          <Input id="sw-site" value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={300} dir="ltr" placeholder={t.software.websiteHint} disabled={saving} />
        </div>
        {numField("sw-staff", t.software.staffCount, staff, setStaff)}
        {numField("sw-wa", t.software.whatsappNumbers, wa, setWa)}
        {numField("sw-ig", t.software.instagramAccounts, ig, setIg)}
        {numField("sw-ms", t.software.messengerPages, ms, setMs)}
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="sw-other">{t.software.otherChannels}</Label>
          <Input id="sw-other" value={other} onChange={(e) => setOther(e.target.value)} maxLength={500} dir="auto" placeholder={t.software.otherChannelsHint} disabled={saving} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-status">{t.software.status}</Label>
          <Select value={status} onValueChange={(v) => setStatus(v as SoftwareStatus)} disabled={saving}>
            <SelectTrigger id="sw-status" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{SOFTWARE_STATUSES.map((s) => <SelectItem key={s} value={s}>{t.software.statuses[s]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sw-owner">{t.software.owner}</Label>
          <Select value={ownerId} onValueChange={setOwnerId} disabled={saving}>
            <SelectTrigger id="sw-owner" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t.software.noOwner}</SelectItem>
              {owners.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="sw-req">{t.software.requirements}</Label>
          <Textarea id="sw-req" value={requirements} onChange={(e) => setRequirements(e.target.value)} rows={5} maxLength={4000} dir="auto" disabled={saving} />
        </div>
      </div>
      <DialogFooter>
        <Button onClick={save} disabled={saving || clientName.trim() === ""}>{saving ? t.common.saving : t.common.save}</Button>
      </DialogFooter>
    </>
  );
}
