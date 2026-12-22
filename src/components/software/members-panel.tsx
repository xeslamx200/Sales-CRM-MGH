"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/app/status-badge";
import { useI18n } from "@/components/i18n-provider";
import { setSoftwareMember, setSoftwareTeam } from "@/actions/software";

export type MemberCompany = { id: string; name: string; candidates: { id: string; name: string }[]; listed: { id: string; name: string; team: boolean }[];
  teams: { id: string; name: string }[]; chosenTeam: string | null; fromTeam: { id: string; name: string }[] };

/** The owner picks who may open the software section, per company, and whether each person is on the software team (files, stages) or sales (client details only). */
export function MembersPanel({ companies }: { companies: MemberCompany[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<Record<string, "team" | "sales">>({});
  const set = (companyId: string, userId: string, enabled: boolean, team: boolean) => start(async () => {
    const res = await setSoftwareMember({ companyId, userId, enabled, team });
    if (!res.ok) { toast.error(res.error); return; }
    setChoice((c) => ({ ...c, [companyId]: "" }));
    router.refresh();
  });
  const pickTeam = (companyId: string, teamId: string | null) => start(async () => {
    const res = await setSoftwareTeam({ companyId, teamId });
    if (!res.ok) { toast.error(res.error); return; }
    router.refresh();
  });
  return (
    <div className="flex flex-col gap-4" data-testid="software-members">
      <p className="text-xs text-muted-foreground">{t.software.accessHint}</p>
      <p className="text-xs text-muted-foreground">{t.software.roleHint}</p>
      {companies.map((c) => (
        <div key={c.id} className="flex flex-col gap-2">
          {companies.length > 1 && <h3 className="text-sm font-semibold">{c.name}</h3>}
          <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-3">
            <p className="text-sm font-medium">{t.software.crmTeam}</p>
            <p className="text-xs text-muted-foreground">{t.software.crmTeamHint}</p>
            <Select value={c.chosenTeam ?? "__none__"} onValueChange={(v) => pickTeam(c.id, v === "__none__" ? null : v)} disabled={pending}>
              <SelectTrigger className="w-64" aria-label={t.software.crmTeam}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t.software.crmTeamNone}</SelectItem>
                {c.teams.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {c.fromTeam.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-2">
                {c.fromTeam.map((p) => (
                  <li key={p.id} className="inline-flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-sm">
                    <span dir="auto">{p.name}</span><StatusBadge tone="primary">{t.software.roleTeam}</StatusBadge><span className="text-xs text-muted-foreground">{t.software.fromTeam}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {c.listed.length === 0 ? <p className="text-sm text-muted-foreground">{t.software.noPeople}</p> : (
            <ul className="flex flex-wrap gap-2">
              {c.listed.map((p) => (
                <li key={p.id} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-1 ps-3 pe-1 text-sm">
                  <span dir="auto">{p.name}</span>
                  <button type="button" disabled={pending} title={t.software.roleLabel} onClick={() => set(c.id, p.id, true, !p.team)} className="rounded-full">
                    <StatusBadge tone={p.team ? "primary" : "neutral"}>{p.team ? t.software.roleTeam : t.software.roleSales}</StatusBadge>
                  </button>
                  <Button size="icon-xs" variant="ghost" disabled={pending} aria-label={`${t.software.removePerson}: ${p.name}`} onClick={() => set(c.id, p.id, false, false)}><X /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={choice[c.id] ?? ""} onValueChange={(v) => setChoice((s) => ({ ...s, [c.id]: v }))}>
              <SelectTrigger className="w-64" aria-label={t.software.addPerson}><SelectValue placeholder={t.software.choosePerson} /></SelectTrigger>
              <SelectContent>{c.candidates.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={kind[c.id] ?? "sales"} onValueChange={(v) => setKind((s) => ({ ...s, [c.id]: v as "team" | "sales" }))}>
              <SelectTrigger className="w-44" aria-label={t.software.roleLabel}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="team">{t.software.roleTeam}</SelectItem>
                <SelectItem value="sales">{t.software.roleSales}</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" disabled={pending || !choice[c.id]} onClick={() => set(c.id, choice[c.id]!, true, (kind[c.id] ?? "sales") === "team")}>{t.software.addPerson}</Button>
          </div>
        </div>
      ))}
    </div>
  );
}
