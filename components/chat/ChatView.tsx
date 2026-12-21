"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChatEmptyState } from "@/components/chat/ChatEmptyState";
import {
  ChatInputBar,
  type ChatQuickAction,
  type ChatScanPayload,
} from "@/components/chat/ChatInputBar";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { EntryFormLayout } from "@/components/entry/EntryFormLayout";
import { EntryPageHeader } from "@/components/entry/EntryPageHeader";
import { UpgradePrompt } from "@/components/chat/UpgradePrompt";
import { apiFetch } from "@/lib/api-client";
import {
  CATEGORY_LABELS,
  isPaymentChoiceCard,
  isReceiptSplitCard,
  type ChatMessageRow,
  type ReceiptItemChanges,
} from "@/lib/chat-types";
import { personalExpenseLabel } from "@/lib/personal-categories";
import { downscaleImage, generateThumbnail } from "@/lib/image-utils";

/** C8 (T9) — ปุ่มลัด/ตัวอย่างของ Rizq โหมดร้าน (ตรงกับความสามารถที่มีจริง) */
const SHOP_QUICK_ACTIONS: ChatQuickAction[] = [
  { label: "☀️ สรุปเช้า", mode: "brief", brief: "morning" },
  { label: "🌙 สรุปปิดร้าน", mode: "brief", brief: "closing" },
  { label: "สัปดาห์นี้อะไรขายดี", text: "สัปดาห์นี้อะไรขายดี ควรทำอะไรต่อ", mode: "send" },
  { label: "วันนี้ขายได้เท่าไร", text: "วันนี้รายรับเท่าไร แยกเงินสดกับโอน", mode: "send" },
  { label: "เงินเหลือเท่าไร", text: "ตอนนี้ร้านเหลือเงินเท่าไร", mode: "send" },
  { label: "+ จดรายรับ", text: "ขายได้ ", mode: "prefill" },
  { label: "− จดรายจ่าย", text: "จ่าย ", mode: "prefill" },
  { label: "ใช้เงินร้านส่วนตัว", text: "เอาเงินร้านไปใช้ส่วนตัว ", mode: "prefill" },
];
const SHOP_PLACEHOLDERS = [
  "พิมพ์ เช่น ขายได้ 3200 เงินสด 1200 โอน 2000",
  "เช่น จ่ายค่าส่ง Flash 85",
  "เช่น ซื้อน้ำแข็ง 40 เงินสด",
  "เช่น สัปดาห์นี้อะไรขายดี ควรทำอะไรต่อ",
  "เช่น เดือนนี้ค่าใช้จ่ายหมวดไหนเยอะสุด",
];

type ChatPostFailure = { ok: false; status: number; message: string; code?: string; retryable?: boolean };

/**
 * C3 · ลองใหม่ได้อย่างปลอดภัยเฉพาะเมื่อ server ยืนยันว่า rollback แล้ว (ไม่มีรายการ ไม่เสียเครดิต)
 * status 0 (เน็ตหลุด) ไม่นับ: server อาจจดไปแล้ว ส่งใหม่ด้วย key ใหม่จะได้รายการซ้ำ
 */
function canRetry(res: ChatPostFailure): boolean {
  if (res.code === "ai_unavailable") return res.retryable === true;
  return res.code === "ai_processing_failed";
}

type ChatPostResponse = {
  userMessage?: ChatMessageRow;
  messages: ChatMessageRow[];
};

type UpdateCategoryResponse = {
  ok: true;
  category: string;
  categoryLabel: string;
};

type ConfirmReceiptResponse = {
  ok: true;
  entryIds: string[];
};

type CancelReceiptResponse = {
  ok: true;
};

type UpdatePaymentResponse = {
  ok: true;
  paymentMethod: "cash" | "transfer";
};

type UpdateKindResponse = {
  ok: true;
  entryId: string;
  kind: "income" | "expense";
  category: string;
  categoryLabel: string;
};

const TEMP_LOADING_ID = "temp-loading";

function withoutTempMessages(messages: ChatMessageRow[]): ChatMessageRow[] {
  return messages.filter((m) => !m.id.startsWith("temp-") && m.id !== TEMP_LOADING_ID);
}

function makeLoadingMessage(content: string): ChatMessageRow {
  return {
    id: TEMP_LOADING_ID,
    role: "assistant",
    content,
    imageThumb: null,
    entryId: null,
    entryKind: null,
    cardData: null,
    createdAt: new Date().toISOString(),
    isLoading: true,
  };
}

export function ChatView({
  initialMessages,
  currency,
  apiBase = "/api/chat",
  variant = "shop",
  freeMonthly,
  legacyPass,
}: {
  initialMessages: ChatMessageRow[];
  currency: string;
  apiBase?: string;
  variant?: "shop" | "personal" | "booth";
  freeMonthly?: { remaining: number; total: number; resetsAt: string };
  legacyPass?: { remainingChats: number; expiresAt: string };
}) {
  const isPersonal = variant === "personal";
  const isBooth = variant === "booth";
  const router = useRouter();
  const [messages, setMessages] = useState(initialMessages);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; retry: (() => void) | null } | null>(null);
  const [prefill, setPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const [quotaPrompt, setQuotaPrompt] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, quotaPrompt]);

  function handleQuotaExceeded(
    res: { status: number; code?: string; message?: string },
  ): boolean {
    if (res.status === 429 && res.code === "quota_exceeded") {
      setMessages((prev) => withoutTempMessages(prev));
      setQuotaPrompt(res.message ?? "AI credits หมดแล้ว — อัพเกรดเพื่อใช้ต่อ");
      setError(null);
      setSending(false);
      return true;
    }
    return false;
  }

  async function postAiRequest(url: string, body: object) {
    const options = {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify(body),
    };
    const result = await apiFetch<ChatPostResponse>(url, options);
    // A lost response may follow a successful charge. Retry only with the original key.
    return !result.ok && result.status === 0 ? apiFetch<ChatPostResponse>(url, options) : result;
  }

  async function handleSend(text: string) {
    const tempUser: ChatMessageRow = {
      id: `temp-${Date.now()}`,
      role: "user",
      content: text,
      imageThumb: null,
      entryId: null,
      entryKind: null,
      cardData: null,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUser, makeLoadingMessage("กำลังวิเคราะห์...")]);
    setSending(true);
    setError(null);
    setFailure(null);
    setQuotaPrompt(null);

    const res = await postAiRequest(apiBase, { text });

    if (res.ok && res.data?.messages) {
      const { userMessage, messages: replies } = res.data;
      setMessages((prev) => [
        ...withoutTempMessages(prev),
        userMessage ?? { ...tempUser, id: `sent-${tempUser.id}` },
        ...replies,
      ]);
      router.refresh();
    } else if (!res.ok && res.code === "duplicate_ai_request") {
      setMessages((prev) => withoutTempMessages(prev));
      setError(res.message);
      router.refresh();
    } else if (!res.ok && handleQuotaExceeded(res)) {
      // quota prompt shown
    } else if (!res.ok) {
      setMessages((prev) => withoutTempMessages(prev));
      const message = res.status === 0
        ? "ส่งไม่สำเร็จเพราะการเชื่อมต่อหลุด ตรวจในแชทก่อนว่าจดไปแล้วหรือยัง แล้วค่อยส่งใหม่ครับ"
        : res.message;
      setFailure({ message, retry: canRetry(res) ? () => void handleSend(text) : null });
      if (res.status === 0) router.refresh();
    } else {
      setMessages((prev) => withoutTempMessages(prev));
      setError("ส่งข้อความไม่สำเร็จ");
    }

    setSending(false);
  }

  function handleScanStart(caption?: string) {
    const tempUser: ChatMessageRow = {
      id: `temp-${Date.now()}`,
      role: "user",
      content: caption || "📷 สลิป",
      imageThumb: null,
      entryId: null,
      entryKind: null,
      cardData: null,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [
      ...prev,
      tempUser,
      makeLoadingMessage("กำลังอ่านใบเสร็จ..."),
    ]);
    setSending(true);
    setError(null);
    setFailure(null);
    setQuotaPrompt(null);
  }

  async function handleScan({ file, mediaType, caption }: ChatScanPayload) {
    let imageBase64: string;
    let thumbnail: string;
    try {
      imageBase64 = await downscaleImage(file, mediaType);
      thumbnail = await generateThumbnail(file, mediaType);
    } catch (imageError) {
      console.error("chat image prepare failed", imageError);
      throw new Error("เปิดรูปนี้ไม่ได้ ลองถ่ายหรือเลือกรูปใหม่ครับ");
    }

    const scanUrl = isPersonal || isBooth ? apiBase : `${apiBase}/scan`;
    const res = await postAiRequest(scanUrl, {
      imageBase64,
      mediaType,
      thumbnail,
      caption,
      kind: "expense",
      slipType: "receipt",
    });

    if (res.ok && res.data?.messages) {
      setMessages((prev) => [...withoutTempMessages(prev), ...res.data.messages]);
      router.refresh();
    } else if (!res.ok && res.code === "duplicate_ai_request") {
      setMessages((prev) => withoutTempMessages(prev));
      setError(res.message);
      router.refresh();
    } else if (!res.ok && handleQuotaExceeded(res)) {
      // quota prompt shown
    } else {
      setMessages((prev) => withoutTempMessages(prev));
      const message = res.ok ? "สแกนสลิปไม่สำเร็จ" : res.message;
      const payload = { file, mediaType, caption };
      setFailure({
        message,
        retry:
          !res.ok && canRetry(res)
            ? () => {
                handleScanStart(caption);
                handleScan(payload).catch(() => {
                  setMessages((prev) => withoutTempMessages(prev));
                  setSending(false);
                });
              }
            : null,
      });
      throw new Error(message);
    }

    setSending(false);
  }

  /** C4 (T5) — ตอบการ์ดถามกลับ: เงินสด/โอน = จดเลย · แยก = ปิดคำถามแล้วเติมข้อความให้พิมพ์ยอดต่อ */
  async function handleChoosePayment(messageId: string, method: "cash" | "transfer" | "split") {
    const card = messages.find((m) => m.id === messageId)?.cardData;
    const res = await apiFetch<{ message: ChatMessageRow }>(`${apiBase}/${messageId}/choose-payment`, {
      method: "POST",
      body: JSON.stringify({ paymentMethod: method }),
    });
    if (!res.ok) {
      if (res.code === "already_answered") router.refresh();
      throw new Error(res.message);
    }
    setMessages((prev) => prev.map((m) => (m.id === messageId ? res.data.message : m)));
    if (method === "split" && card && isPaymentChoiceCard(card)) {
      const base = (card.sourceText ?? "").trim();
      setPrefill({ text: `${base}${base ? " " : ""}เงินสด `, nonce: Date.now() });
    } else {
      router.refresh();
    }
  }

  /** C9 (T8) — ของร้าน/ส่วนตัว · ยืนยันเงินเจ้าของ (ไม่เรียก AI ไม่หักเครดิต) */
  async function handleChooseScope(messageId: string, scope: "shop" | "personal") {
    const res = await apiFetch<{ message: ChatMessageRow }>(`${apiBase}/${messageId}/choose-scope`, {
      method: "POST",
      body: JSON.stringify({ scope }),
    });
    if (!res.ok) {
      if (res.code === "already_answered") router.refresh();
      throw new Error(res.message);
    }
    setMessages((prev) => prev.map((m) => (m.id === messageId ? res.data.message : m)));
    router.refresh();
  }

  async function handleConfirmOwner(
    messageId: string,
    input: { memberId: string; paymentMethod: "cash" | "transfer" } | { cancel: true },
  ) {
    const res = await apiFetch<{ message: ChatMessageRow }>(`${apiBase}/${messageId}/choose-owner`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      if (res.code === "already_answered") router.refresh();
      throw new Error(res.message);
    }
    setMessages((prev) => prev.map((m) => (m.id === messageId ? res.data.message : m)));
    router.refresh();
  }

  async function handleCategoryChange(messageId: string, category: string) {
    const res = await apiFetch<UpdateCategoryResponse>(
      `${apiBase}/${messageId}/update-category`,
      {
        method: "POST",
        body: JSON.stringify({ category }),
      },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.cardData && !isReceiptSplitCard(m.cardData)
            ? {
                ...m,
                cardData: {
                  ...m.cardData,
                  category: res.data.category,
                  categoryLabel: res.data.categoryLabel,
                },
              }
            : m,
        ),
      );
      router.refresh();
      return;
    }

    const message = res.ok ? "แก้หมวดไม่สำเร็จ" : res.message;
    setError(message);
    throw new Error(message);
  }

  async function handleConfirmReceipt(messageId: string) {
    const res = await apiFetch<ConfirmReceiptResponse>(
      `${apiBase}/${messageId}/confirm-receipt`,
      { method: "POST" },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || !isReceiptSplitCard(m.cardData)) return m;
          return {
            ...m,
            cardData: {
              ...m.cardData,
              status: "confirmed" as const,
              entryIds: res.data.entryIds,
            },
          };
        }),
      );
      router.refresh();
      return;
    }

    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  async function handleCancelReceipt(messageId: string) {
    const res = await apiFetch<CancelReceiptResponse>(
      `${apiBase}/${messageId}/cancel-receipt`,
      { method: "POST" },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || !isReceiptSplitCard(m.cardData)) return m;
          return {
            ...m,
            cardData: {
              ...m.cardData,
              status: "cancelled" as const,
            },
          };
        }),
      );
      router.refresh();
      return;
    }

    throw new Error(res.ok ? "ยกเลิกไม่สำเร็จ" : res.message);
  }

  async function handleUpdateReceiptItem(
    messageId: string,
    itemId: string,
    changes: ReceiptItemChanges,
  ) {
    const res = await apiFetch<{ ok: true; itemsSum: string }>(
      `${apiBase}/${messageId}/update-receipt-item`,
      {
        method: "PATCH",
        body: JSON.stringify({ itemId, ...changes }),
      },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || !isReceiptSplitCard(m.cardData)) return m;
          return {
            ...m,
            cardData: {
              ...m.cardData,
              itemsSum: res.data.itemsSum,
              items: m.cardData.items.map((item) => {
                if (item.id !== itemId) return item;
                const updated = { ...item };
                if (changes.note !== undefined) updated.note = changes.note;
                if (changes.amount !== undefined) updated.amount = changes.amount;
                if (changes.category !== undefined) {
                  updated.category = changes.category;
                  updated.categoryLabel = isPersonal
                    ? personalExpenseLabel(changes.category)
                    : CATEGORY_LABELS[changes.category] ?? "อื่นๆ";
                }
                return updated;
              }),
            },
          };
        }),
      );
      return;
    }

    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  async function handleKindChange(messageId: string, kind: "income" | "expense") {
    const res = await apiFetch<UpdateKindResponse>(
      `${apiBase}/${messageId}/update-kind`,
      {
        method: "PATCH",
        body: JSON.stringify({ kind }),
      },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.cardData && !isReceiptSplitCard(m.cardData)
            ? {
                ...m,
                entryId: res.data.entryId,
                entryKind: res.data.kind,
                cardData: {
                  ...m.cardData,
                  kind: res.data.kind,
                  category: res.data.category,
                  categoryLabel: res.data.categoryLabel,
                },
              }
            : m,
        ),
      );
      router.refresh();
      return;
    }

    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  async function handlePaymentMethodChange(
    messageId: string,
    paymentMethod: "cash" | "transfer",
  ) {
    const res = await apiFetch<UpdatePaymentResponse>(
      `${apiBase}/${messageId}/update-payment`,
      {
        method: "PATCH",
        body: JSON.stringify({ paymentMethod }),
      },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.cardData && !isReceiptSplitCard(m.cardData)
            ? {
                ...m,
                cardData: {
                  ...m.cardData,
                  paymentMethod: res.data.paymentMethod,
                },
              }
            : m,
        ),
      );
      router.refresh();
      return;
    }

    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  async function handleReceiptMetaChange(
    messageId: string,
    meta: { paymentMethod: "cash" | "transfer" },
  ) {
    const res = await apiFetch<UpdatePaymentResponse>(
      `${apiBase}/${messageId}/update-receipt-meta`,
      {
        method: "PATCH",
        body: JSON.stringify(meta),
      },
    );

    if (res.ok && res.data) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || !isReceiptSplitCard(m.cardData)) return m;
          return {
            ...m,
            cardData: {
              ...m.cardData,
              paymentMethod: res.data.paymentMethod,
            },
          };
        }),
      );
      router.refresh();
      return;
    }

    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  /** C10 (T11) — สรุปเช้า / สรุปปิดร้าน (ไม่ผ่าน AI ไม่หักเครดิต) */
  async function handleBrief(kind: "morning" | "closing") {
    if (sending) return;
    setSending(true);
    setError(null);
    setFailure(null);
    setMessages((prev) => [...prev, makeLoadingMessage("กำลังสรุป...")]);
    const res = await apiFetch<{ userMessage: ChatMessageRow; messages: ChatMessageRow[] }>(
      `${apiBase}/brief`,
      { method: "POST", body: JSON.stringify({ kind }) },
    );
    setMessages((prev) =>
      res.ok && res.data
        ? [...withoutTempMessages(prev), res.data.userMessage, ...res.data.messages]
        : withoutTempMessages(prev),
    );
    if (!res.ok) setError(res.message);
    setSending(false);
  }

  /** C7 (T10) — ปุ่ม "ถูกต้อง" */
  async function handleConfirmEntry(messageId: string) {
    const res = await apiFetch<{ ok: true }>(`${apiBase}/${messageId}/confirm-entry`, {
      method: "POST",
    });
    if (res.ok) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.cardData && !isReceiptSplitCard(m.cardData) && !("cardType" in m.cardData)
            ? { ...m, cardData: { ...m.cardData, confirmed: true } }
            : m,
        ),
      );
      return;
    }
    setError(res.message);
    throw new Error(res.message);
  }

  /** C7 (T10) — แผง "แก้": จำนวนเงิน + รายละเอียด */
  async function handleUpdateEntryDetails(
    messageId: string,
    details: { amount: string; note: string | null },
  ) {
    const res = await apiFetch<{ ok: true; amount: string; note: string | null }>(
      `${apiBase}/${messageId}/update-entry`,
      { method: "PATCH", body: JSON.stringify(details) },
    );
    if (res.ok && res.data) {
      const { amount, note } = res.data;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.cardData && !isReceiptSplitCard(m.cardData) && !("cardType" in m.cardData)
            ? { ...m, cardData: { ...m.cardData, amount, note } }
            : m,
        ),
      );
      router.refresh();
      return;
    }
    throw new Error(res.ok ? "บันทึกไม่สำเร็จ" : res.message);
  }

  async function handleDelete(messageId: string) {
    const target = messages.find((m) => m.id === messageId);
    const isReceipt =
      target?.cardData != null && isReceiptSplitCard(target.cardData);

    const res = await apiFetch<{ ok: true }>(`${apiBase}/${messageId}/delete-entry`, {
      method: "POST",
    });

    if (res.ok) {
      if (isPersonal || isReceipt) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, entryId: null } : m)),
        );
      }
      router.refresh();
    } else {
      setError(res.message);
    }
  }

  return (
    <EntryFormLayout
      dataContext={isPersonal ? "personal-ai-chat" : isBooth ? "booth-ai-chat" : "ai-chat"}
      pad={
        <ChatInputBar
          onSend={async (...args) => {
            try { return await handleSend(...args); }
            finally { if (freeMonthly || legacyPass) router.refresh(); }
          }}
          onScan={async (...args) => {
            try { return await handleScan(...args); }
            finally { if (freeMonthly || legacyPass) router.refresh(); }
          }}
          onScanStart={handleScanStart}
          onScanError={(message) => {
            setMessages((prev) => withoutTempMessages(prev));
            // handleScan ตั้งเหตุผลจริง + ปุ่มลองใหม่ไว้แล้ว อย่าเขียนทับด้วยข้อความกลาง
            setFailure((prev) => prev ?? { message, retry: null });
            setSending(false);
          }}
          sending={sending}
          prefill={prefill}
          quickActions={variant === "shop" ? SHOP_QUICK_ACTIONS : undefined}
          placeholders={variant === "shop" ? SHOP_PLACEHOLDERS : undefined}
          onBrief={variant === "shop" ? (kind) => void handleBrief(kind) : undefined}
        />
      }
    >
      <EntryPageHeader title="Rizq" backLabel="← กลับ" />

      <div className="flex flex-col gap-3 px-4 py-4">
        {freeMonthly && (
          <div className="rounded-xl border border-rz-border bg-rz-card p-3 text-sm text-rz-text">
            <p>เครดิต AI ของบัญชีเหลือ {freeMonthly.remaining} / {freeMonthly.total}</p>
            {isBooth && <p className="text-xs text-rz-muted">ใช้ร่วมกับร้านและบูธอื่นในบัญชีนี้</p>}
            <p className="text-xs text-rz-muted">
              ถาม Rizq หรือสแกนสลิป 1 เครดิต · สแกนใบเสร็จ 2 เครดิต
            </p>
            <p className="text-xs text-rz-muted">
              เติมวันที่ {new Date(freeMonthly.resetsAt).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" })}
            </p>
            {freeMonthly.remaining <= freeMonthly.total * 0.2 && (
              <p className="mt-2">
                {freeMonthly.remaining === 0 ? "เครดิตเดือนนี้หมดแล้ว" : "เครดิตใกล้หมด"}{" · "}
                <button type="button" className="text-rz-green underline" onClick={() => router.push("/entry")}>บันทึกเอง</button>
              </p>
            )}
          </div>
        )}
        {legacyPass && (
          <p className="rounded-xl border border-rz-border bg-rz-card p-3 text-sm text-rz-text">
            Event Pass เดิม · ถามได้อีก {legacyPass.remainingChats} ครั้ง · หมดอายุ{" "}
            {new Date(legacyPass.expiresAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}
          </p>
        )}
        {messages.length === 0 && <ChatEmptyState />}
        {messages.map((message) => (
          <ChatMessage
            key={message.id}
            message={message}
            currency={currency}
            onDelete={handleDelete}
            onCategoryChange={handleCategoryChange}
            onConfirmReceipt={handleConfirmReceipt}
            onCancelReceipt={handleCancelReceipt}
            onUpdateReceiptItem={handleUpdateReceiptItem}
            onPaymentMethodChange={handlePaymentMethodChange}
            onKindChange={handleKindChange}
            onReceiptMetaChange={handleReceiptMetaChange}
            onChoosePayment={variant === "shop" ? handleChoosePayment : undefined}
            onChooseScope={variant === "shop" ? handleChooseScope : undefined}
            onConfirmOwner={variant === "shop" ? handleConfirmOwner : undefined}
            onConfirmEntry={variant === "shop" ? handleConfirmEntry : undefined}
            onUpdateEntryDetails={variant === "shop" ? handleUpdateEntryDetails : undefined}
            variant={variant}
          />
        ))}
        {quotaPrompt && (
          <div>
            <UpgradePrompt
              message={quotaPrompt}
              onUpgrade={() => router.push("/pricing")}
            />
            {isBooth && (
              <button type="button" className="tap-target text-rz-green underline" onClick={() => router.push("/entry")}>
                บันทึกเอง
              </button>
            )}
          </div>
        )}
        {failure && (
          <div className="rounded-xl border border-rz-red/40 bg-rz-card p-3 text-sm" role="alert">
            <p className="text-rz-red">{failure.message}</p>
            {failure.retry && (
              <button
                type="button"
                className="tap-target mt-2 rounded-lg bg-rz-green px-4 py-2 text-sm font-medium text-rz-bg disabled:opacity-60"
                disabled={sending}
                onClick={() => {
                  const retry = failure.retry;
                  setFailure(null);
                  retry?.();
                }}
              >
                ลองใหม่
              </button>
            )}
          </div>
        )}
        {error && (
          <p className="text-center text-xs text-rz-red" role="alert">
            {error}
          </p>
        )}
        <div ref={bottomRef} />
      </div>
    </EntryFormLayout>
  );
}
