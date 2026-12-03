import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, FileText, ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-header";
import { DataTable, type Column } from "@/components/app/data-table";
import { StatusBadge, type Tone } from "@/components/app/status-badge";
import { getViewer } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { todayBounds } from "@/server/crm";
import { str } from "@/lib/search-params";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format.ts";
import { parseMonth } from "@/lib/commission.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TONE: Record<"pending" | "confirmed", Tone> = { pending: "warning", confirmed: "success" };

type Row = {
  id: string; amount: number; currency: string; paid_on: string; status: "pending" | "confirmed"; booking_id: string | null; booked_on?: string | null;
  contact: { id: string; full_name: string; phone_e164: string | null } | null;
  offering: { name: string } | null;
};

/**
 * The payments credited to ONE employee in one month: the rows behind their card on the performance page (confirmed and pending). A payment belongs to
 * the month of its BOOKING (a payment with no booking: its payment date); the database decides which ones (performance_payment_ids) so the list always adds up to the card.
 * Who may open it is the same as who sees the card: the person must be in the viewer's report_monthly_commission rows.
 */
export default async function EmployeePaymentsPage({ params, searchParams }: PageProps<"/performance/[userId]">) {
  const viewer = await getViewer();
  const { t, locale } = viewer;
  const { userId } = await params;
  const company = viewer.activeCompany;
  if (!company || !UUID.test(userId)) notFound();
  const sp = await searchParams;
  const tz = company.timezone ?? "UTC";
  const month = parseMonth(str(sp, "month")) ?? `${todayBounds(tz).date.slice(0, 7)}-01`;
  const supabase = await createClient();
  const perf = await supabase.rpc("report_monthly_commission", { p_company_id: company.id, p_month: month });
  if (perf.error) throw perf.error;
  const person = (perf.data ?? []).find((r) => r.user_id === userId);
  if (!person) notFound();
  const ids = await supabase.rpc("performance_payment_ids", { p_company_id: company.id, p_user_id: userId, p_month: month });
  if (ids.error) throw ids.error;
  const paymentIds = (ids.data ?? []).map((r) => r.payment_id).slice(0, 1000);
  const { data, error } = paymentIds.length === 0 ? { data: [], error: null } : await supabase.from("payments").select(
    "id, amount, currency, paid_on, status, booking_id, "
    + "contact:contacts!payments_contact_id_fkey(id, full_name, phone_e164), offering:company_offerings!payments_offering_id_company_id_fkey(name)",
  ).in("id", paymentIds).order("created_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as unknown as Row[];
  // the booking day each payment is counted on (a payment with no booking has none: its payment date is used)
  const bookingIds = [...new Set(rows.map((r) => r.booking_id).filter((x): x is string => !!x))];
  if (bookingIds.length) {
    const { data: bk, error: bkError } = await supabase.from("workshop_bookings").select("id, created_at").in("id", bookingIds);
    if (bkError) throw bkError;
    const dayOf = new Map((bk ?? []).map((b) => [b.id, b.created_at]));
    for (const r of rows) r.booked_on = r.booking_id ? dayOf.get(r.booking_id) ?? null : null;
  }
  rows.sort((a, b) => ((b.booked_on ?? b.paid_on) > (a.booked_on ?? a.paid_on) ? 1 : -1));
  const proofOf = new Map<string, { id: string; mime: string }>();
  if (rows.length) {
    const { data: files } = await supabase.from("attachments").select("id, entity_id, mime_type").eq("entity_type", "payment").in("entity_id", rows.map((r) => r.id)).order("created_at");
    for (const f of files ?? []) if (!proofOf.has(f.entity_id)) proofOf.set(f.entity_id, { id: f.id, mime: f.mime_type });
  }
  const cur = person.target_currency;
  const money = (n: number) => formatCurrency(n, cur, locale);
  const monthLabel = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`));

  const columns: Column<Row>[] = [
    { key: "booked", header: t.bookings.colBooked, cell: (r) => <span className="whitespace-nowrap">{r.booked_on ? formatDate(r.booked_on, tz, locale) : "—"}</span> },
    { key: "date", header: t.payments.paidOn, cell: (r) => <span className="whitespace-nowrap">{formatDate(r.paid_on, "UTC", locale)}</span> },
    { key: "customer", header: t.payments.colCustomer, cell: (r) => (
      <div className="min-w-0">
        {r.contact ? <Link href={`/contacts/${r.contact.id}`} className="font-medium text-foreground hover:text-primary hover:underline">{r.contact.full_name}</Link> : "—"}
        {r.contact?.phone_e164 && <p className="ltr-nums text-xs text-muted-foreground">{r.contact.phone_e164}</p>}
      </div>
    ) },
    { key: "workshop", header: t.payments.colWorkshop, cell: (r) => r.offering?.name ?? "—" },
    { key: "amount", header: t.payments.colAmount, cell: (r) => <span className="ltr-nums font-semibold">{formatNumber(Number(r.amount), locale)} {r.currency}</span> },
    { key: "status", header: t.payments.colStatus, cell: (r) => <StatusBadge tone={TONE[r.status]}>{t.payments.status[r.status]}</StatusBadge> },
    { key: "proof", header: t.payments.colProof, cell: (r) => proofOf.has(r.id)
      ? <Button asChild variant="ghost" size="xs"><a href={`/api/attachments/${proofOf.get(r.id)?.id}`} target="_blank" rel="noopener noreferrer">{proofOf.get(r.id)?.mime === "application/pdf" ? <FileText /> : <ImageIcon />}{t.payments.viewProof}</a></Button>
      : <span className="text-xs text-destructive">{t.payments.noProof}</span> },
    { key: "booking", header: t.performance.invoice, cell: (r) => r.booking_id
      ? <Button asChild variant="outline" size="xs"><Link href={`/bookings/${r.booking_id}`}>{t.performance.openInvoice}</Link></Button>
      : "—" },
  ];

  return (
    <>
      <PageHeader title={`${t.performance.invoicesOf} ${person.full_name}`} description={`${company.name} · ${monthLabel}`}
        actions={<Button asChild variant="outline" size="sm"><Link href={`/performance?month=${month.slice(0, 7)}`}><ArrowRight className="ltr:rotate-180" />{t.performance.backToPerformance}</Link></Button>} />
      <div className="grid gap-3 sm:grid-cols-2">
        {([[t.performance.colAmount, Number(person.achieved_amount)], [t.performance.colPending, Number(person.pending_amount)]] as const).map(([label, value]) => (
          <div key={label} className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/5">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="ltr-nums mt-1 text-2xl font-semibold">{money(value)}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t.performance.invoicesNote}</p>
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty={{ title: t.performance.invoicesEmpty }} />
    </>
  );
}
