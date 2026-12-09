"use client";
import { createContext, useContext, useState } from "react";
import { Check, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { bulkTasks } from "@/actions/work";
import { fmt } from "@/i18n";

type BulkAction = "complete" | "cancel";

const Selection = createContext<{
  selectable: Set<string>; picked: ReadonlySet<string>; allPicked: boolean;
  toggle: (id: string, on: boolean) => void; toggleAll: (on: boolean) => void;
} | null>(null);

function useSelection() {
  const ctx = useContext(Selection);
  if (!ctx) throw new Error("TaskSelection missing");
  return ctx;
}

/** Holds which rows of the table are ticked and shows the bar that acts on them. `ids` are the rows that can be ticked (open tasks). */
export function TaskSelection({ ids, children }: { ids: string[]; children: React.ReactNode }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const selectable = new Set(ids);
  // A row that left the page or is no longer open drops out of the selection by itself.
  const chosen = ids.filter((id) => picked.has(id));
  const allPicked = selectable.size > 0 && chosen.length === selectable.size;
  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  const toggleAll = (on: boolean) => setPicked(on ? new Set(selectable) : new Set());

  const b = t.tasks.bulk;

  const confirm = (action: BulkAction, title: string, hint: string, label: string, trigger: React.ReactNode) => (
    <ConfirmDialog
      trigger={trigger}
      title={fmt(title, { n: chosen.length })}
      description={hint}
      confirmLabel={label}
      destructive={action === "cancel"}
      onConfirm={async () => {
        const res = await bulkTasks({ ids: chosen, action });
        if (res.ok) {
          toast.success(fmt(b.result, { n: res.data.count }));
          toggleAll(false);
        }
        return res;
      }}
    />
  );

  return (
    <Selection.Provider value={{ selectable, picked, allPicked, toggle, toggleAll }}>
      {children}
      {chosen.length > 0 && (
        // Sticks to the bottom of the screen, so ticking a row never moves the table.
        <div role="toolbar" aria-label={b.toolbar} className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-lg">
          <span className="text-sm font-medium">{fmt(b.selected, { n: chosen.length })}</span>
          {!allPicked && <Button variant="ghost" size="sm" onClick={() => toggleAll(true)}>{b.selectAll}</Button>}
          <Button variant="ghost" size="sm" onClick={() => toggleAll(false)}>{b.clear}</Button>
          <div className="ms-auto flex flex-wrap gap-2">
            {confirm("complete", b.completeTitle, b.completeHint, b.complete,
              <Button size="sm"><Check />{b.complete} ({chosen.length})</Button>)}
            {confirm("cancel", b.cancelTitle, b.cancelHint, b.cancel,
              <Button size="sm" variant="outline"><XCircle />{b.cancel} ({chosen.length})</Button>)}
          </div>
        </div>
      )}
    </Selection.Provider>
  );
}

export function TaskSelectAll() {
  const { t } = useI18n();
  const { allPicked, toggleAll } = useSelection();
  return <Checkbox checked={allPicked} onCheckedChange={(v) => toggleAll(v === true)} aria-label={t.tasks.bulk.selectAll} />;
}

export function TaskCheckbox({ id, title }: { id: string; title: string }) {
  const { t } = useI18n();
  const { selectable, picked, toggle } = useSelection();
  if (!selectable.has(id)) return null;
  return <Checkbox checked={picked.has(id)} onCheckedChange={(v) => toggle(id, v === true)} aria-label={fmt(t.tasks.bulk.selectOne, { title })} />;
}
