"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/server/action";
import { quickReplyPrepareSchema, quickReplySaveSchema, quickReplySendSchema } from "@/schemas/quick-replies";
import {
  deleteQuickReplyServer, prepareQuickReplyUpload as prepareUpload, saveQuickReplyServer, sendQuickReplyServer, type QuickReplySendResult,
} from "@/server/whatsapp/quick-replies";

/** One-time signed URL for uploading a file of a ready message (managers only). */
export async function prepareQuickReplyUpload(input: z.input<typeof quickReplyPrepareSchema>): Promise<ActionResult<{ path: string; token: string }>> {
  return runAction(quickReplyPrepareSchema, input, (d) => prepareUpload(d));
}

/** Create or edit a ready message (managers only: the database refuses everybody else). */
export async function saveQuickReply(input: z.input<typeof quickReplySaveSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(quickReplySaveSchema, input, async (d) => {
    const id = await saveQuickReplyServer(d);
    revalidatePath("/admin/quick-replies");
    revalidatePath("/inbox");
    return { id };
  });
}

const deleteSchema = z.object({ id: z.uuid() });

export async function deleteQuickReply(input: z.input<typeof deleteSchema>): Promise<ActionResult<null>> {
  return runAction(deleteSchema, input, async (d) => {
    await deleteQuickReplyServer(d.id);
    revalidatePath("/admin/quick-replies");
    revalidatePath("/inbox");
    return null;
  });
}

/** Send a ready message into a conversation (any salesperson who may reply there). */
export async function sendQuickReply(input: z.input<typeof quickReplySendSchema>): Promise<ActionResult<QuickReplySendResult>> {
  return runAction(quickReplySendSchema, input, async (d) => {
    const out = await sendQuickReplyServer(d);
    revalidatePath("/inbox");
    return out;
  });
}
