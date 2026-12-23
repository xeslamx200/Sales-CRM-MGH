"use client";
import { useEffect, useRef, useState } from "react";
import { UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/components/i18n-provider";
import { searchCallContacts, type CallContact } from "@/actions/calls";

/** Pick the CRM contact behind a project (by name or number), so its calls and WhatsApp chat show in the project's timeline. */
export function ContactField({ id, companyId, value, onChange, disabled }: {
  id: string; companyId: string; value: CallContact | null; onChange: (c: CallContact | null) => void; disabled?: boolean;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [found, setFound] = useState<CallContact[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (value || text.trim().length < 2) return;
    const mine = ++seq.current;
    const h = setTimeout(async () => {
      const res = await searchCallContacts({ companyId, q: text });
      if (mine === seq.current && res.ok) setFound(res.data);
    }, 250);
    return () => clearTimeout(h);
  }, [text, companyId, value]);

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        <UserRound className="size-4 text-primary" />
        <span className="font-medium" dir="auto">{value.name || "—"}</span>
        {value.phone && <bdi dir="ltr" className="text-muted-foreground">{value.phone}</bdi>}
        <Button type="button" size="icon-xs" variant="ghost" className="ms-auto" aria-label={t.software.contactClear} onClick={() => { onChange(null); setText(""); }} disabled={disabled}><X /></Button>
      </div>
    );
  }
  const matches = text.trim().length < 2 ? [] : found;
  return (
    <>
      <Input id={id} value={text} onChange={(e) => setText(e.target.value)} dir="auto" autoComplete="off" placeholder={t.calls.numberPlaceholder} disabled={disabled} />
      {matches.length > 0 && (
        <ul className="rounded-lg border bg-popover text-sm shadow-sm">
          {matches.map((c) => (
            <li key={c.id}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-muted" onClick={() => { onChange(c); setFound([]); }}>
                <span className="font-medium" dir="auto">{c.name}</span>
                {c.phone && <bdi dir="ltr" className="text-xs text-muted-foreground">{c.phone}</bdi>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
