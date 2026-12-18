import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ChatView } from "@/components/chat/ChatView";
import { CONTEXT_COOKIE, resolveTodayContext } from "@/lib/context";
import { getBoothChatMessages } from "@/lib/booth-chat-queries";
import { getCurrentUser } from "@/lib/session";
import { getSubscriptionStatus, getTokenBudgetForContext } from "@/lib/subscription-user";

export const dynamic = "force-dynamic";

export default async function BoothChatPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id } = await params;

  const cookieStore = await cookies();
  const ctx = await resolveTodayContext(
    user.id,
    undefined,
    cookieStore.get(CONTEXT_COOKIE)?.value,
  );

  if (ctx.mode !== "booth" || ctx.boothId !== id) {
    redirect("/home");
  }

  const [messages, subscription] = await Promise.all([
    getBoothChatMessages(user.id, id),
    getSubscriptionStatus(user.id),
  ]);
  const budget = await getTokenBudgetForContext(user.id, "booth", subscription.plan, id);

  return (
    <ChatView
      initialMessages={messages}
      currency={user.currency}
      apiBase={`/api/booth/${id}/chat`}
      variant="booth"
      freeMonthly={budget.freeMonthly}
      legacyPass={subscription.plan === "event_pass" && subscription.expiresAt ? {
        remainingChats: budget.creditsRemaining.rizq_chat,
        expiresAt: new Date(Math.min(
          Date.parse(subscription.expiresAt),
          budget.expiresAt ? Date.parse(budget.expiresAt) : Infinity,
        )).toISOString(),
      } : undefined}
    />
  );
}
