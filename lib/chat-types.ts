export type ChatCardData = {
  kind: "income" | "expense";
  amount: string;
  category: string;
  categoryLabel: string;
  paymentMethod?: "cash" | "transfer";
  note: string | null;
  entryDate: string;
  confidence: "low" | "medium" | "high";
  /** C7 (T10) — ผู้ใช้กด "ถูกต้อง" แล้ว (การ์ดพับเหลือสรุป) */
  confirmed?: boolean;
  /** B6 (T14) — Rizq ไม่แน่ใจว่า วัตถุดิบ หรือ อุปกรณ์ → การ์ดมีปุ่ม 2 ตัวเลือก (เลือกแล้วหายไป) */
  askCategory?: boolean;
};

export type ReceiptLineItem = {
  id: string;
  note: string;
  amount: string;
  category: string;
  categoryLabel: string;
  confidence: "low" | "medium" | "high";
  selected: boolean;
};

export type ReceiptItemChanges = {
  category?: string;
  note?: string;
  amount?: string;
};

export type ChatReceiptCardData = {
  cardType: "receipt_split";
  kind: "expense";
  merchantName: string | null;
  entryDate: string;
  paymentMethod: "cash" | "transfer";
  totalAmount: string;
  itemsSum: string;
  status: "pending" | "confirmed" | "cancelled";
  items: ReceiptLineItem[];
  entryIds?: string[];
  confidence: "low" | "medium" | "high";
};

/**
 * C4 (T5) — Rizq ถามกลับว่าเงินสดหรือโอน ก่อนจด (ยังไม่มีรายการเงินจนกว่าจะกดปุ่ม)
 * pending = ข้อมูลที่ AI อ่านได้ เก็บฝั่ง server · กดปุ่มแล้วการ์ดนี้กลายเป็นการ์ดรายการปกติ (ChatCardData)
 */
export type ChatPaymentChoiceCardData = {
  cardType: "payment_choice";
  status: "pending" | "cancelled";
  question: string;
  pending: {
    kind: "income" | "expense";
    amount: string;
    category: string;
    categoryLabel: string;
    note: string | null;
    entryDate: string;
    confidence: "low" | "medium" | "high";
    askCategory?: boolean;
  };
  /** ข้อความเดิมของผู้ใช้ — ใช้เติมช่องพิมพ์เมื่อกด "แยก" */
  sourceText: string | null;
};

/**
 * C9 (T8) — เงินของเจ้าของ/หุ้นส่วน ไม่ใช่รายรับ-รายจ่ายร้าน
 *   withdraw = เอาเงินร้านไปใช้ส่วนตัว → "ถอนกำไร" ของหุ้นส่วน (หักเงินคงเหลือ · ไม่เกินส่วนแบ่งกำไร)
 *   invest   = เอาเงินส่วนตัวมาใส่ร้าน → "ลงทุน" ของหุ้นส่วน (ลงบัญชีคู่ ทุนเจ้าของ)
 * ยังไม่บันทึกจนกว่าจะกดยืนยันบนการ์ด (เลือกหุ้นส่วน/วิธีจ่ายถ้ายังไม่รู้)
 */
export type ChatOwnerChoiceCardData = {
  cardType: "owner_choice";
  status: "pending" | "processing" | "cancelled";
  question: string;
  pending: {
    direction: "withdraw" | "invest";
    amount: string;
    note: string | null;
    entryDate: string;
    paymentMethod: "cash" | "transfer" | null;
    memberId: string | null;
  };
  members: { id: string; name: string }[];
};

/** C9 (T8) — บันทึกเงินเจ้าของแล้ว */
export type ChatOwnerTxCardData = {
  cardType: "owner_tx";
  direction: "withdraw" | "invest";
  amount: string;
  paymentMethod: "cash" | "transfer";
  memberName: string;
  note: string | null;
  entryDate: string;
};

/** C9 (T8) — รายจ่ายที่ฟังเหมือนของใช้ส่วนตัว → ถาม "ของร้านหรือส่วนตัว" ก่อนจด */
export type ChatScopeChoiceCardData = {
  cardType: "scope_choice";
  status: "pending" | "cancelled";
  question: string;
  pending: {
    amount: string;
    category: string;
    categoryLabel: string;
    note: string | null;
    entryDate: string;
    paymentMethod: "cash" | "transfer" | null;
    confidence: "low" | "medium" | "high";
    askCategory?: boolean;
  };
  sourceText: string | null;
};

export type ChatCardPayload =
  | ChatCardData
  | ChatReceiptCardData
  | ChatPaymentChoiceCardData
  | ChatOwnerChoiceCardData
  | ChatOwnerTxCardData
  | ChatScopeChoiceCardData;

export type ChatMessageRow = {
  id: string;
  role: "user" | "assistant";
  content: string | null;
  imageThumb: string | null;
  entryId: string | null;
  entryKind: "income" | "expense" | null;
  cardData: ChatCardPayload | null;
  createdAt: string;
  isLoading?: boolean;
};

export const RECEIPT_ITEM_CATEGORY_KEYS = [
  "materials",
  "equipment",
  "beverages",
  "packaging",
  "utilities",
  "other",
] as const;

export type ReceiptItemCategoryKey = (typeof RECEIPT_ITEM_CATEGORY_KEYS)[number];

export const CATEGORY_LABELS: Record<string, string> = {
  materials: "วัตถุดิบ",
  equipment: "อุปกรณ์",
  beverages: "เครื่องดื่ม",
  packaging: "บรรจุภัณฑ์",
  utilities: "สาธารณูปโภค",
  other: "อื่นๆ",
  food: "อาหาร",
  salary: "เงินเดือน",
  marketing: "การตลาด",
  rent: "ค่าเช่า",
  transport: "ขนส่ง",
};

export function isPaymentChoiceCard(
  card: ChatCardPayload | null,
): card is ChatPaymentChoiceCardData {
  return card != null && "cardType" in card && card.cardType === "payment_choice";
}

export function isOwnerChoiceCard(card: ChatCardPayload | null): card is ChatOwnerChoiceCardData {
  return card != null && "cardType" in card && card.cardType === "owner_choice";
}
export function isOwnerTxCard(card: ChatCardPayload | null): card is ChatOwnerTxCardData {
  return card != null && "cardType" in card && card.cardType === "owner_tx";
}
export function isScopeChoiceCard(card: ChatCardPayload | null): card is ChatScopeChoiceCardData {
  return card != null && "cardType" in card && card.cardType === "scope_choice";
}

export function isReceiptSplitCard(
  card: ChatCardPayload | null,
): card is ChatReceiptCardData {
  return card != null && "cardType" in card && card.cardType === "receipt_split";
}
