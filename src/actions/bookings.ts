"use server";
import { currentRates } from "@/server/fx";
import { revalidatePath } from "next/cache";
import { createClient } from "@/server/supabase/server";
import { check, must, runAction, type ActionResult } from "@/server/action";
import { requirePermission } from "@/server/auth/permissions";
import { limitUser } from "@/server/rate-limit";
import { requestLocale } from "@/server/i18n";
import { errorKey, userMessage } from "@/lib/errors.ts";
import { reassignBookingSchema, type ReassignBookingInput,
  approveDiscountSchema, bookingPaymentSchema, bookingSchema, cancelBookingSchema, discountRequestSchema, editBookingSchema, editPaymentSchema, rejectDiscountSchema, workshopOptionsSchema,
  type ApproveDiscountInput, type BookingInput, type BookingPaymentInput, type CancelBookingInput, type DiscountRequestInput, type EditBookingInput, type EditPaymentInput, type RejectDiscountInput,
} from "@/schemas/bookings";
import { z } from "zod";

// Every rule (price lookup and freezing, discount policy and approval, capacity, duplicates, overpayment, who may do what) is enforced by the database
// functions of migrations 985 / 986. These actions validate the shape, call them with the user's own session, and translate errors.

export type GroupOption = { id: string; name: string; sessions: string[]; capacity: number | null; booked: number; attendance: "online" | "offline" | null };
export type ExistingBooking = { id: string; kind: "full" | "session"; sessionDate: string | null; status: string; finalPrice: number; currency: string; createdAt: string; owner: string | null };

/** Active groups (with seats taken) of one workshop, for the booking form. The price is typed by the employee, not read from a table. */
export async function workshopOptions(input: z.input<typeof workshopOptionsSchema>): Promise<ActionResult<{ groups: GroupOption[] }>> {
  return runAction(workshopOptionsSchema, input, async ({ offeringId }) => {
    const supabase = await createClient();
    const [groups, stats] = await Promise.all([
      supabase.from("workshop_groups").select("id, name, sessions, capacity, attendance, is_active").eq("offering_id", offeringId).eq("is_active", true).order("starts_on"),
      supabase.rpc("workshop_group_stats", { p_offering_id: offeringId }),
    ]);
    if (groups.error) throw groups.error;
    if (stats.error) throw stats.error;
    const booked = new Map((stats.data ?? []).map((s) => [s.group_id, Number(s.booked)]));
    return {
      groups: (groups.data ?? []).map((g) => ({ id: g.id, name: g.name, sessions: g.sessions, capacity: g.capacity, booked: booked.get(g.id) ?? 0, attendance: g.attendance as GroupOption["attendance"] })),
    };
  });
}

const existingSchema = z.object({ contactId: z.uuid(), groupId: z.uuid() });
/** What the customer already has (active bookings) in this group: the form shows it and asks the employee to confirm another one. */
export async function existingBookings(input: z.input<typeof existingSchema>): Promise<ActionResult<ExistingBooking[]>> {
  return runAction(existingSchema, input, async (d) => {
    const supabase = await createClient();
    const rows = check(await supabase.rpc("booking_existing_for", { p_contact_id: d.contactId, p_group_id: d.groupId })) ?? [];
    return rows.map((r) => ({ id: r.booking_id, kind: r.booking_kind as ExistingBooking["kind"], sessionDate: r.session_date, status: r.status, finalPrice: Number(r.final_price), currency: r.currency, createdAt: r.created_at, owner: r.owner_name }));
  });
}

/** Create a booking. A discount above 10 % does NOT apply: the booking is created at the full price and the discount waits for approval. */
export async function createBooking(input: BookingInput): Promise<ActionResult<{ bookingId: string; paymentId: string | null; paymentError: string | null; awaitingApproval: boolean }>> {
  return runAction(bookingSchema, input, async (d) => {
    const supabase = await createClient();
    const grp = check(await supabase.from("workshop_groups").select("company_id").eq("id", d.groupId).maybeSingle());
    await requirePermission(grp?.company_id, "create_bookings");
    const id = must(await supabase.rpc("create_workshop_booking", {
      p_contact_id: d.contactId, p_group_id: d.groupId, p_country: d.country, p_attendance: d.attendance,
      p_booked_on: d.bookedOn ?? undefined, p_booked_by: d.bookedBy ?? undefined, p_kind: d.kind, p_session_date: d.kind === "session" ? d.sessionDate ?? undefined : undefined, p_confirm_repeat: d.confirmRepeat === true,
      p_price: d.price as number, p_currency: d.currency.toUpperCase(), p_payment_mode: d.paymentMode, p_remind_on: d.paymentMode === "deposit" ? d.remindOn ?? undefined : undefined,
      p_note: d.note ?? undefined,
    }));
    revalidatePath("/bookings");
    // optional first payment: a separate, checked call (the booking exists either way; a refused payment is reported, never hidden)
    let paymentError: string | null = null;
    let paymentId: string | null = null;
    // a booking made by anybody but a company admin waits for approval (migration 1012): no payment can be recorded until a company admin approves it
    const created = await supabase.from("workshop_bookings").select("status").eq("id", id).maybeSingle();
    const awaitingApproval = created.data?.status === "pending_approval";
    // paid in full = the whole typed price is recorded as the payment; a deposit = the amount typed beside it
    const toPay = d.paymentMode === "full" ? (d.price as number) : d.paidNow;
    if (toPay != null && toPay > 0) {
      try {
        await limitUser(supabase, "payment");
        await currentRates();   // a payment in a foreign currency needs a rate younger than 48 h: refresh it first (only when older than 6 h)
        paymentId = must(await supabase.rpc("record_booking_payment", { p_booking_id: id, p_amount: toPay }));
        revalidatePath("/payments"); revalidatePath("/customer-payments");
      } catch (err) {
        paymentError = userMessage(errorKey(err), await requestLocale());
      }
    }
    return { bookingId: id, paymentId, paymentError, awaitingApproval };
  });
}

const approveBookingSchema = z.object({ bookingId: z.uuid(), note: z.string().trim().max(300).optional() });
/** Approve a booking that waits for approval (company admins only: the database function checks it, re-checks the seat and the duplicate rule). */
export async function approveBooking(input: z.input<typeof approveBookingSchema>): Promise<ActionResult<null>> {
  return runAction(approveBookingSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("approve_workshop_booking", { p_id: d.bookingId, p_note: d.note || undefined }));
    revalidatePath("/bookings"); revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/workshops"); revalidatePath("/");
    return null;
  });
}

export async function cancelBooking(input: CancelBookingInput): Promise<ActionResult<null>> {
  return runAction(cancelBookingSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("cancel_workshop_booking", { p_id: d.bookingId, p_reason: d.reason }));
    revalidatePath("/bookings"); revalidatePath(`/bookings/${d.bookingId}`);
    return null;
  });
}

/** Record a payment on a booking, in the booking's currency (status pending until an approver decides). */
export async function recordBookingPayment(input: BookingPaymentInput): Promise<ActionResult<{ paymentId: string }>> {
  return runAction(bookingPaymentSchema, input, async (d) => {
    const supabase = await createClient();
    const bk = check(await supabase.from("workshop_bookings").select("company_id").eq("id", d.bookingId).maybeSingle());
    await requirePermission(bk?.company_id, "record_payments");
    await limitUser(supabase, "payment");
    await currentRates();   // see createBooking: the rate must be fresh before a foreign-currency payment is recorded
    const id = must(await supabase.rpc("record_booking_payment", { p_booking_id: d.bookingId, p_amount: d.amount, p_paid_on: d.paidOn ?? undefined, p_note: d.note ?? undefined }));
    revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/payments"); revalidatePath("/customer-payments");
    return { paymentId: id };
  });
}

export async function requestDiscount(input: DiscountRequestInput): Promise<ActionResult<null>> {
  return runAction(discountRequestSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("request_booking_discount", { p_booking_id: d.bookingId, p_type: d.type, p_value: d.value, p_reason: d.reason }));
    revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/bookings");
    return null;
  });
}

export async function approveDiscount(input: ApproveDiscountInput): Promise<ActionResult<null>> {
  return runAction(approveDiscountSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("approve_booking_discount", { p_request_id: d.requestId, p_note: d.note ?? undefined }));
    revalidatePath("/bookings"); revalidatePath("/customer-payments");
    return null;
  });
}

export async function rejectDiscount(input: RejectDiscountInput): Promise<ActionResult<null>> {
  return runAction(rejectDiscountSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("reject_booking_discount", { p_request_id: d.requestId, p_reason: d.reason }));
    revalidatePath("/bookings");
    return null;
  });
}

/**
 * A super admin corrects a booking (price, currency, payment mode, reminder day) and/or the amounts of its payments, with ONE reason; the database
 * checks who and keeps a before / after row for every change. Only what really changed is sent. The booking goes first, then each payment: if a payment
 * is refused after the booking was saved, the page is refreshed and the error is reported (nothing is hidden).
 */
export async function editBooking(input: EditBookingInput): Promise<ActionResult<null>> {
  return runAction(editBookingSchema, input, async (d) => {
    const supabase = await createClient();
    const bk = check(await supabase.from("workshop_bookings").select("list_price, currency, payment_mode, remind_on").eq("id", d.bookingId).maybeSingle());
    const pays = check(await supabase.rpc("booking_payments", { p_booking_id: d.bookingId })) ?? [];
    const newRemind = d.paymentMode === "deposit" ? d.remindOn ?? null : null;
    const bookingSame = bk != null && Number(bk.list_price) === d.price && String(bk.currency).trim() === d.currency.toUpperCase() && bk.payment_mode === d.paymentMode && (bk.remind_on ?? null) === newRemind;
    const changed = d.payments.filter((p) => { const x = pays.find((y) => y.payment_id === p.paymentId); return x != null && x.status !== "rejected" && Number(x.amount) !== p.amount; });
    const refresh = () => { revalidatePath("/bookings"); revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/customer-payments"); revalidatePath("/payments"); revalidatePath("/"); };
    try {
      if (!bookingSame) {
        if (bk != null && String(bk.currency).trim() !== d.currency.toUpperCase()) await currentRates();   // the payments move to the new currency at today's rate (at most 48 h old)
        check(await supabase.rpc("edit_workshop_booking", {
          p_id: d.bookingId, p_price: d.price as number, p_currency: d.currency.toUpperCase(), p_payment_mode: d.paymentMode,
          // the function has no default for the reminder day: leaving it out makes PostgREST look for a different function, so an empty day is sent as null
          p_remind_on: newRemind as unknown as string, p_reason: d.reason,
        }));
      }
      for (const p of changed) check(await supabase.rpc("edit_payment_amount", { p_payment_id: p.paymentId, p_amount: p.amount, p_reason: d.reason }));
    } finally {
      refresh();
    }
    return null;
  });
}

/** A super admin corrects the amount of a payment (pending or confirmed) with a reason. */
export async function editPayment(input: EditPaymentInput): Promise<ActionResult<null>> {
  return runAction(editPaymentSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("edit_payment_amount", { p_payment_id: d.paymentId, p_amount: d.amount, p_reason: d.reason }));
    revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/bookings"); revalidatePath("/customer-payments"); revalidatePath("/payments"); revalidatePath("/");
    return null;
  });
}

/** A super admin or the company's admin moves a booking (and its payments) to another employee, with a reason; the database checks who and keeps the history. */
export async function reassignBooking(input: ReassignBookingInput): Promise<ActionResult<null>> {
  return runAction(reassignBookingSchema, input, async (d) => {
    const supabase = await createClient();
    check(await supabase.rpc("reassign_booking_owner", { p_booking_id: d.bookingId, p_new_owner: d.newOwner, p_reason: d.reason }));
    revalidatePath(`/bookings/${d.bookingId}`); revalidatePath("/bookings"); revalidatePath("/customer-payments"); revalidatePath("/payments"); revalidatePath("/performance"); revalidatePath("/");
    return null;
  });
}
