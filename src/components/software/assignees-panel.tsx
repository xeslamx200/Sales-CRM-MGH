"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useI18n } from "@/components/i18n-provider";
import { setSoftwareAssignees } from "@/actions/software";

type Person = { id: string; name: string };

/** Who on the software team works on the project: names for everyone, and an edit dialog for the software team and company admins. */
export function AssigneesPanel({ projectId, assigned, candidates, canEdit }: { projectId: string; assigned: Person[]; candidates: Person[]; canEdit: boolean }) {
  const { t } = useI18n();
  const a = t.software.assignees;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, start] = useTransition();
  // someone who left the team stays visible (and can be removed) until the list is saved
  const options = [...candidates, ...assigned.filter((x) => !candidates.some((c) => c.id === x.id))];

  const save = () => start(async () => {
    const res = await setSoftwareAssignees({ projectId, userIds: [...picked].filter((id) => candidates.some((c) => c.id === id)) });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(a.saved);
    setOpen(false);
    router.refresh();
  });

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="software-assignees">
      {assigned.length === 0
        ? <span className="text-sm text-muted-foreground">{a.none}</span>
        : assigned.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border bg-primary/5 px-2.5 py-1 text-sm">
            <UserRound className="size-3.5 text-primary" /><span dir="auto">{p.name}</span>
          </span>
        ))}
      {canEdit && (
        <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v) setPicked(new Set(assigned.map((x) => x.id))); }}>
          <DialogTrigger asChild><Button size="sm" variant="ghost"><Pencil />{a.edit}</Button></DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{a.dialogTitle}</DialogTitle>
              <DialogDescription>{a.dialogHint}</DialogDescription>
            </DialogHeader>
            {options.length === 0 ? <p className="text-sm text-muted-foreground">{a.noPeople}</p> : (
              <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                {options.map((p) => {
                  const on = picked.has(p.id);
                  const gone = !candidates.some((c) => c.id === p.id);
                  return (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                        <Checkbox checked={on} disabled={saving || (gone && !on)} onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(p.id); else n.delete(p.id); return n; })} />
                        <span dir="auto" className={gone ? "text-muted-foreground line-through" : undefined}>{p.name}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <DialogFooter><Button onClick={save} disabled={saving}>{saving ? t.common.saving : t.common.save}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
