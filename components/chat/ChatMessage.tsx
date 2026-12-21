import {
  isOwnerChoiceCard,
  isOwnerTxCard,
  isPaymentChoiceCard,
  isReceiptSplitCard,
  isScopeChoiceCard,
  type ChatCardData,
  type ChatMessageRow,
  type ReceiptItemChanges,
} from "@/lib/chat-types";
import { ChatOwnerChoiceCard, ChatOwnerTxCard, ChatScopeChoiceCard } from "@/components/chat/ChatOwnerCards";
import { ChatPaymentChoiceCard } from "@/components/chat/ChatPaymentChoiceCard";
import { ChatEntryCard } from "@/components/chat/ChatEntryCard";
import { ChatReceiptCard } from "@/components/chat/ChatReceiptCard";

export function ChatMessage({
  message,
  currency,
  onDelete,
  onCategoryChange,
  onConfirmReceipt,
  onCancelReceipt,
  onUpdateReceiptItem,
  onPaymentMethodChange,
  onKindChange,
  onReceiptMetaChange,
  onChoosePayment,
  onChooseScope,
  onConfirmOwner,
  onConfirmEntry,
  onUpdateEntryDetails,
  variant = "shop",
}: {
  message: ChatMessageRow;
  currency: string;
  onDelete: (messageId: string) => void;
  onCategoryChange: (messageId: string, category: string) => Promise<void>;
  onConfirmReceipt: (messageId: string) => Promise<void>;
  onCancelReceipt: (messageId: string) => Promise<void>;
  onUpdateReceiptItem: (
    messageId: string,
    itemId: string,
    changes: ReceiptItemChanges,
  ) => Promise<void>;
  onPaymentMethodChange: (
    messageId: string,
    paymentMethod: "cash" | "transfer",
  ) => Promise<void>;
  onKindChange: (messageId: string, kind: "income" | "expense") => Promise<void>;
  onReceiptMetaChange: (
    messageId: string,
    meta: { paymentMethod: "cash" | "transfer" },
  ) => Promise<void>;
  /** C4 (T5) — ปุ่มเงินสด/โอน/แยก บนการ์ดถามกลับ */
  onChoosePayment?: (messageId: string, method: "cash" | "transfer" | "split") => Promise<void>;
  /** C9 (T8) */
  onChooseScope?: (messageId: string, scope: "shop" | "personal") => Promise<void>;
  onConfirmOwner?: (
    messageId: string,
    input: { memberId: string; paymentMethod: "cash" | "transfer" } | { cancel: true },
  ) => Promise<void>;
  /** C7 (T10) — การ์ดยืนยัน ถูกต้อง / แก้ / ยกเลิก */
  onConfirmEntry?: (messageId: string) => Promise<void>;
  onUpdateEntryDetails?: (
    messageId: string,
    details: { amount: string; note: string | null },
  ) => Promise<void>;
  variant?: "shop" | "personal" | "booth";
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-rz-green px-4 py-2.5 text-sm text-rz-bg">
          {message.imageThumb ? (
            <div>
              {message.content && message.content !== "📷 สลิป" && (
                <p className="mb-2">{message.content}</p>
              )}
              <div className="overflow-hidden rounded-lg">
                <img
                  src={`data:image/jpeg;base64,${message.imageThumb}`}
                  alt="สลิป"
                  className="h-auto max-w-[200px] object-contain"
                />
              </div>
            </div>
          ) : (
            message.content
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      {message.isLoading ? (
        <div className="max-w-[80%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card px-4 py-2.5">
          <div className="flex items-center gap-2">
            <div className="h-2 w-2 animate-pulse rounded-full bg-[#4ADE9E]" />
            <span className="text-[12px] text-[#5A7499]">{message.content}</span>
          </div>
        </div>
      ) : message.cardData ? (
        isOwnerTxCard(message.cardData) ? (
          <ChatOwnerTxCard card={message.cardData} />
        ) : isOwnerChoiceCard(message.cardData) ? (
          onConfirmOwner ? (
            <ChatOwnerChoiceCard messageId={message.id} card={message.cardData} onConfirm={onConfirmOwner} />
          ) : (
            <div className="max-w-[80%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card px-4 py-2.5 text-sm text-rz-text">
              {message.cardData.question}
            </div>
          )
        ) : isScopeChoiceCard(message.cardData) ? (
          onChooseScope ? (
            <ChatScopeChoiceCard messageId={message.id} card={message.cardData} onChoose={onChooseScope} />
          ) : (
            <div className="max-w-[80%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card px-4 py-2.5 text-sm text-rz-text">
              {message.cardData.question}
            </div>
          )
        ) : isPaymentChoiceCard(message.cardData) ? (
          onChoosePayment ? (
            <ChatPaymentChoiceCard messageId={message.id} card={message.cardData} onChoose={onChoosePayment} />
          ) : (
            <div className="max-w-[80%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card px-4 py-2.5 text-sm text-rz-text">
              {message.cardData.question}
            </div>
          )
        ) : isReceiptSplitCard(message.cardData) ? (
          <ChatReceiptCard
            messageId={message.id}
            card={message.cardData}
            onConfirm={onConfirmReceipt}
            onCancel={onCancelReceipt}
            onUpdateItem={onUpdateReceiptItem}
            onReceiptMetaChange={variant === "shop" ? onReceiptMetaChange : undefined}
            personal={variant === "personal"}
          />
        ) : (
          <ChatEntryCard
            card={message.cardData as ChatCardData}
            messageId={message.id}
            entryId={message.entryId}
            onDelete={onDelete}
            onCategoryChange={onCategoryChange}
            onPaymentMethodChange={
              variant === "shop" || variant === "booth" ? onPaymentMethodChange : undefined
            }
            onKindChange={variant === "shop" || variant === "booth" ? onKindChange : undefined}
            onConfirm={variant === "shop" ? onConfirmEntry : undefined}
            onUpdateDetails={variant === "shop" ? onUpdateEntryDetails : undefined}
            variant={variant}
            currency={currency}
          />
        )
      ) : (
        <div className="max-w-[80%] whitespace-pre-line rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card px-4 py-2.5 text-sm text-rz-text">
          {message.content}
        </div>
      )}
    </div>
  );
}
