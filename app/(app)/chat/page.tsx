import { redirect } from "next/navigation";
import { ChatView } from "@/components/chat/ChatView";
import { listChatMessages } from "@/lib/chat-queries";
import { getCurrentUser } from "@/lib/session";
import { getActiveSubscriptionPlan, getTokenBudgetForContext } from "@/lib/subscription-user";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [messages, budget] = await Promise.all([
    listChatMessages(user.id),
    getActiveSubscriptionPlan(user.id).then(plan => getTokenBudgetForContext(user.id, "regular", plan)),
  ]);

  return <ChatView initialMessages={messages} currency={user.currency} freeMonthly={budget.freeMonthly} />;
}
