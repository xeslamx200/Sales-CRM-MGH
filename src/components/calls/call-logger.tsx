"use client";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PhoneCall, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/components/i18n-provider";
import { logCall, searchCallContacts, type CallContact } from "@/actions/calls";
import { CALL_NOTE_MAX, CALL_OUTCOMES, type CallOutcome } from "@/lib/calls.ts";
import { normalizePhone, PHONE_COUNTRIES, PHONE_COUNTRY_CODES, type PhoneCountryCode } from "@/lib/phone.ts";
import { cn } from "@/lib/utils";

const COUNTRY_KEY = "crm.callCountry";
const noSubscribe = () => () => {};
const storedCountry = (): PhoneCountryCode | null => {
  const v = window.localStorage.getItem(COUNTRY_KEY);
  return (PHONE_COUNTRY_CODES as readonly string[]).includes(v ?? "") ? (v as PhoneCountryCode) : null;
};

/** Log a call in a few taps: pick the number from the system (or type a new one with its country), pick what happened, done. */
export function CallLogger({ companies, defaultCompanyId, defaultCountryCode }: { companies: { value: string; label: string }[]; defaultCompanyId: string; defaultCountryCode: PhoneCountryCode }) {
  const { t, locale } = useI18n();
  // the country a local number ("012…") belongs to: the person's last choice on this device, else the company's country
  const remembered = useSyncExternalStore(noSubscribe, storedCountry, () => null);
  const [chosenCountry, setChosenCountry] = useState<PhoneCountryCode | null>(null);
  const country = chosenCountry ?? remembered ?? defaultCountryCode;
  const pickCountry = (v: string) => { setChosenCountry(v as PhoneCountryCode); window.localStorage.setItem(COUNTRY_KEY, v); };
  const router = useRouter();
  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<CallContact | null>(null);
  const [found, setFound] = useState<CallContact[]>([]);
  const [name, setName] = useState("");
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const seq = useRef(0);

  useEffect(() => {
    if (picked || text.trim().length < 2) return;
    const mine = ++seq.current;
    const id = setTimeout(async () => {
      const res = await searchCallContacts({ companyId, q: text });
      if (mine === seq.current && res.ok) setFound(res.data);
    }, 250);
    return () => clearTimeout(id);
  }, [text, companyId, picked]);

  const matches = picked || text.trim().length < 2 ? [] : found;
  const typedPhone = (() => { const r = normalizePhone(text, country); return r.ok ? r.e164 : null; })();
  const canSave = outcome !== null && (picked !== null || typedPhone !== null) && !pending;

  const save = () => start(async () => {
    if (!outcome) return;
    const res = await logCall({ companyId, contactId: picked?.id ?? null, phone: text, countryCode: country, name, outcome, note });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(res.data.created ? t.calls.savedNew : t.calls.saved);
    setText(""); setPicked(null); setFound([]); setName(""); setOutcome(null); setNote("");
    router.refresh();
  });

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4" data-testid="call-logger">
      <div className="grid gap-3 sm:grid-cols-2">
        {companies.length > 1 && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="call-company">{t.common.company}</Label>
            <Select value={companyId} onValueChange={(v) => { setCompanyId(v); setPicked(null); setFound([]); }}>
              <SelectTrigger id="call-company" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{companies.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <div className="relative flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="call-number">{t.calls.numberOrName}</Label>
          {picked ? (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <PhoneCall className="size-4 text-primary" />
              <span className="font-medium" dir="auto">{picked.name}</span>
              {picked.phone && <bdi dir="ltr" className="text-muted-foreground">{picked.phone}</bdi>}
              <Button type="button" size="icon-xs" variant="ghost" className="ms-auto" aria-label={t.common.clearFilters} onClick={() => { setPicked(null); setText(""); }}><X /></Button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <Select value={country} onValueChange={pickCountry} disabled={pending}>
                  <SelectTrigger className="w-40 shrink-0" aria-label={t.calls.countryCode} data-testid="call-country"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PHONE_COUNTRIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>{locale === "ar" ? c.ar : c.en} <bdi dir="ltr" className="text-muted-foreground">+{c.code}</bdi></SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input id="call-number" value={text} onChange={(e) => setText(e.target.value)} dir="auto" autoComplete="off" placeholder={t.calls.numberPlaceholder} disabled={pending} />
              </div>
              <p className="text-[11px] text-muted-foreground">{t.calls.countryHint}</p>
              {matches.length > 0 && (
                <ul className="rounded-lg border bg-popover text-sm shadow-sm" data-testid="call-matches">
                  {matches.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-muted" onClick={() => { setPicked(c); setFound([]); }}>
                        <span className="font-medium" dir="auto">{c.name}</span>
                        {c.phone && <bdi dir="ltr" className="text-xs text-muted-foreground">{c.phone}</bdi>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {matches.length === 0 && typedPhone && <p className="rounded-md bg-muted/60 px-2 py-1 text-xs">{t.calls.newNumber}: <bdi dir="ltr" className="font-semibold">{typedPhone}</bdi></p>}
            </>
          )}
        </div>
        {!picked && typedPhone && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="call-name">{t.calls.newName}</Label>
            <Input id="call-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} dir="auto" disabled={pending} />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>{t.calls.outcome}</Label>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.calls.outcome}>
          {CALL_OUTCOMES.map((o) => (
            <button key={o} type="button" role="radio" aria-checked={outcome === o} onClick={() => setOutcome(o)} disabled={pending}
              className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors", outcome === o ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>
              {t.calls.outcomes[o]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="call-note">{t.calls.note}</Label>
        <Textarea id="call-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={CALL_NOTE_MAX} rows={3} dir="auto"
          placeholder={t.calls.notePlaceholder} disabled={pending} data-testid="call-note" />
      </div>
      <div><Button onClick={save} disabled={!canSave}><PhoneCall />{pending ? t.common.saving : t.calls.log}</Button></div>
    </div>
  );
}
