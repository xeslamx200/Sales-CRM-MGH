"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleAlert, CircleDashed, DownloadCloud, Loader2, SearchCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useI18n } from "@/components/i18n-provider";
import { lookupWhatsappNumber } from "@/actions/whatsapp-lookup";
import type { LookupResult } from "@/server/whatsapp/number-lookup";
import { fmt } from "@/i18n";
import { cn } from "@/lib/utils";

/** Admins: find a customer's chat on every WhatsApp number and pull it from Kapso when the CRM does not have it all. */
export function NumberLookup() {
  const { t } = useI18n();
  const i = t.inbox;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [out, setOut] = useState<{ searched: string; results: LookupResult[] } | null>(null);
  const [pending, start] = useTransition();

  const run = () => start(async () => {
    const res = await lookupWhatsappNumber({ phone });
    if (!res.ok) { toast.error(res.error); return; }
    setOut(res.data);
    if (res.data.results.some((r) => r.added > 0)) router.refresh();
  });

  const line = (r: LookupResult) => {
    if (r.status === "error") return { icon: CircleAlert, tone: "text-destructive", text: r.rateLimited ? i.lookupRateLimited : i.lookupError };
    if (r.status === "partial") return { icon: CircleAlert, tone: "text-amber-700", text: r.rateLimited ? i.lookupRateLimited : fmt(i.lookupPartial, { n: r.added }) };
    if (r.status === "pulled") return { icon: DownloadCloud, tone: "text-emerald-700", text: fmt(i.lookupPulled, { n: r.added }) };
    if (r.status === "found") return { icon: CheckCircle2, tone: "text-emerald-700", text: i.lookupFound };
    return { icon: CircleDashed, tone: "text-muted-foreground", text: i.lookupNone };
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setOut(null); }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="rounded-full bg-card" data-testid="number-lookup"><SearchCheck /><span className="max-sm:hidden">{i.lookupButton}</span></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{i.lookupTitle}</DialogTitle>
          <DialogDescription>{i.lookupHelp}</DialogDescription>
        </DialogHeader>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (phone.trim() && !pending) run(); }}>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={i.lookupPlaceholder} dir="ltr" autoComplete="off" autoFocus disabled={pending} aria-label={i.lookupButton} />
          <Button type="submit" disabled={pending || !phone.trim()}>{pending ? <Loader2 className="animate-spin" /> : <SearchCheck />}{i.lookupRun}</Button>
        </form>
        {pending && <p className="text-sm text-muted-foreground">{i.lookupRunning}</p>}
        {out && !pending && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">{fmt(i.lookupSearched, { phone: out.searched })}</p>
            <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
              {out.results.map((r) => {
                const l = line(r);
                return (
                  <li key={r.accountId} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{r.name} {r.phone && <span className="ltr-nums text-xs text-muted-foreground" dir="ltr">{r.phone}</span>}</p>
                      <p className={cn("flex items-center gap-1 text-xs", l.tone)}><l.icon className="size-3.5 shrink-0" />{l.text}</p>
                      <p className="text-xs text-muted-foreground">
                        {[r.customer, r.messages != null ? fmt(i.lookupMessages, { n: r.messages }) : null, r.files > 0 ? fmt(i.lookupFiles, { n: r.files }) : null, !r.kapso ? i.lookupCrmOnly : null].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {r.conversationId && (
                      <Button asChild size="sm" variant="outline" className="shrink-0"><Link href={`/inbox?c=${r.conversationId}`} prefetch={false} onClick={() => setOpen(false)}>{i.lookupOpen}</Link></Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
