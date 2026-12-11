"use client";
import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/app/dialogs";
import { StatusBadge } from "@/components/app/status-badge";
import { useI18n } from "@/components/i18n-provider";
import { setAiAgentAccount } from "@/actions/ai-agent";

/** The agent's switch for one WhatsApp number: off, test mode (the test chats only) or live (real customers, admins only). */
export function AccountControls({ accountId, enabled, testMode, canGoLive }: { accountId: string; enabled: boolean; testMode: boolean; canGoLive: boolean }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const set = (next: { enabled: boolean; testMode: boolean }) => start(async () => {
    const res = await setAiAgentAccount({ accountId, ...next });
    if (res.ok) toast.success(t.aiAgent.updated); else toast.error(res.error);
  });
  const live = enabled && !testMode;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge tone={!enabled ? "neutral" : live ? "danger" : "warning"}>
        {!enabled ? t.aiAgent.stateOff : live ? t.aiAgent.stateLive : t.aiAgent.stateTest}
      </StatusBadge>
      {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      {!enabled && <Button size="sm" disabled={pending} onClick={() => set({ enabled: true, testMode: true })}>{t.aiAgent.turnOnTest}</Button>}
      {enabled && <Button size="sm" variant="outline" disabled={pending} onClick={() => set({ enabled: false, testMode })}>{t.aiAgent.turnOff}</Button>}
      {enabled && live && <Button size="sm" variant="outline" disabled={pending} onClick={() => set({ enabled: true, testMode: true })}>{t.aiAgent.backToTest}</Button>}
      {enabled && !live && canGoLive && (
        <ConfirmDialog
          trigger={<Button size="sm" variant="destructive" disabled={pending}>{t.aiAgent.goLive}</Button>}
          title={t.aiAgent.goLiveTitle}
          description={t.aiAgent.goLiveBody}
          confirmLabel={t.aiAgent.goLive}
          destructive
          successMessage={t.aiAgent.updated}
          onConfirm={() => setAiAgentAccount({ accountId, enabled: true, testMode: false })}
        />
      )}
      {enabled && !live && !canGoLive && <span className="text-xs text-muted-foreground">{t.aiAgent.adminOnly}</span>}
    </div>
  );
}
