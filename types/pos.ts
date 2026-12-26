export const POS_PAYMENT_METHODS = ["cash", "promptpay", "thai_chuay_thai"] as const;
export type PosPaymentMethod = (typeof POS_PAYMENT_METHODS)[number];

/** Bill-level method: single method, or 'split' when paid via multiple methods. */
export type PosBillPaymentMethod = PosPaymentMethod | "split";

export type PosBillPayment = {
  id: string;
  billId: string;
  method: PosPaymentMethod;
  amount: string;
  incomeEntryId: string | null;
  sortOrder: number;
};

export type PosBillStatus = "paid" | "voided";

export type PosBill = {
  id: string;
  userId: string;
  billNo: string;
  status: PosBillStatus;
  totalAmount: string;
  paymentMethod: PosBillPaymentMethod;
  entryDate: string;
  incomeEntryId: string | null;
  createdAt: string;
  voidedAt?: string | null;
  voidReason?: string | null;
};

export type PosBillListItem = {
  id: string;
  billNo: string;
  status: PosBillStatus;
  total: string;
  paymentMethod: PosBillPaymentMethod;
  paidAt: string;
  voidedAt: string | null;
  itemCount: number;
  /** A9 (T13) — คนขาย (snapshot) · null = ไม่ได้เลือก */
  cashierName?: string | null;
};

export type PosBillDetail = PosBill & {
  voidedAt: string | null;
  voidReason: string | null;
  /** A9 (T13) — คนขาย (snapshot) */
  cashierName?: string | null;
  items: PosBillItem[];
  payments?: PosBillPayment[];
};

export type VoidPosBillResult = {
  billId: string;
  status: "voided";
  /** A1 (demo-1226) — ใช้ประกอบข้อความแจ้งเจ้าของร้าน */
  billNo: string;
  /** NUMERIC(12,2) เป็น string — ห้ามแปลงเป็น float */
  total: string;
  paymentMethod: string;
};

export type PosBillItemModifier = {
  modifierName: string;
  priceDelta: string;
};

export type PosBillItem = {
  id: string;
  billId: string;
  productId: string | null;
  productName: string;
  unitSellPrice: string;
  unitCostPrice: string;
  quantity: string;
  lineTotal: string;
  lineCost: string;
  sortOrder: number;
  /** โน้ตต่อรายการ เช่น "ไม่ใส่ผัก" (snapshot ตอนขาย) */
  note: string | null;
  modifiers?: PosBillItemModifier[];
};

export type ClosePosBillInput = {
  /**
   * กันบิลซ้ำ (0118) — รหัสประจำการขายจาก POS · ส่งรหัสเดิมซ้ำ = ได้บิลเดิม
   * ไม่ส่ง = POS เวอร์ชันเก่า/caller ภายใน → ปิดบิลแบบเดิม
   */
  clientRequestId?: string;
  items: { productId: string; qty: number; modifierIds?: string[]; note?: string }[];
  /**
   * คอมโบ (0071) — ราคาและรายการสินค้าอ่านจาก DB ฝั่งเซิร์ฟเวอร์
   * client ส่งมาแค่ "คอมโบใบไหน กี่ชุด" กำหนดราคาเองไม่ได้
   */
  combos?: { comboId: string; qty: number }[];
  /** ค่าบริการเพิ่ม เช่น ค่าส่ง — กลายเป็นบรรทัดในบิล (ไม่มี product_id) */
  surcharges?: { label: string; amount: number }[];
  /** Legacy single-method checkout (full amount). Ignored when `payments` present. */
  paymentMethod?: PosPaymentMethod;
  /** Split payment: 1..3 entries, Σ amount must equal the bill total exactly. */
  payments?: { method: PosPaymentMethod; amount: number }[];
  /**
   * เงินสดที่ลูกค้ายื่นมา (บาท · ทศนิยม ≤ 2) — ใช้เมื่อบิลมีการจ่ายด้วยเงินสด
   * ⚠️ server ตรวจ cashReceived ≥ ส่วนที่จ่ายเงินสดจริง (คิดจากยอดที่ server คำนวณ) และคำนวณเงินทอนเอง
   *    client ส่ง "เงินทอน" มาไม่มีผล (zod strip) · ถ้าจ่ายไม่ใช่เงินสด field นี้ถูกเมิน
   * HTTP route บังคับให้มีเมื่อจ่ายเงินสด (closePosBillSchema) · caller ภายใน (rider/สคริปต์) ส่งยอดพอดีเอง
   */
  cashReceived?: number;
  entryDate?: string;
  /**
   * ผูกบิลนี้เข้าออเดอร์ใน transaction เดียวกัน (กันบิลกำพร้า)
   * ผูกไม่ได้ = ทั้งบิล rollback
   */
  linkOrderId?: string;
  queueAfterPayment?: boolean;
  /**
   * เบอร์สมาชิกที่จะให้แต้มจากบิลนี้ (ไม่บังคับ)
   * ⚠️ แต้มไม่ใช่เงิน — ไม่แตะ total_amount / income_entries / journal
   */
  memberPhone?: string;
  /** ชื่อลูกค้า — เก็บตอนสมัครครั้งแรก ให้บัตรทักชื่อได้ */
  memberName?: string;
  /**
   * Campaign (0074) — client ส่งได้แค่ id หรือ coupon code
   * ⚠️ ห้ามรับจำนวนเงินส่วนลดจาก client เด็ดขาด — server คำนวณใหม่ทั้งหมด
   */
  campaignId?: string;
  couponCode?: string;
  /**
   * สิทธิ์หุ้นส่วน (0086) — client ส่งได้แค่ "คนไหน"
   * ⚠️ ต้นทุน · ส่วนลด · กำไรที่เหลือ server คำนวณจาก DB สดทั้งหมด
   *    ไม่มีทางที่ client จะกำหนดราคาหุ้นส่วนเองได้
   */
  partnerId?: string;
  /**
   * Gift Voucher (0094) — client ส่งได้แค่ token ที่สแกนจาก QR (หรือ URL การ์ด)
   * ⚠️ มูลค่า/สถานะ/วันหมดอายุ อ่านจาก DB ใน transaction — QR เป็นแค่ identifier
   */
  voucherToken?: string;
};

export type PosModifier = {
  id: string;
  groupId: string;
  name: string;
  priceDelta: string;
  isActive: boolean;
  sortOrder: number;
};

export type PosModifierGroup = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  sortOrder: number;
  modifiers: PosModifier[];
};

export type ClosePosBillResult = {
  /** true = บิลนี้ถูกบันทึกไปแล้วจากคำขอก่อนหน้า (0118) — ไม่มีอะไรถูกเขียนเพิ่ม */
  replayed?: boolean;
  orderNo?: string;
  bill: PosBill;
  items: PosBillItem[];
  payments: PosBillPayment[];
  /**
   * เงินสด (มีเมื่อบิลมีการจ่ายเงินสดและ caller ส่ง cashReceived มา) — server คำนวณทั้งคู่
   *   cashDue      = ส่วนที่จ่ายด้วยเงินสด (ยอดจริงหลังส่วนลดที่ server ตัดสิน)
   *   cashReceived = ที่ยื่นมา (ปัด 2 ตำแหน่ง)
   *   changeAmount = cashReceived − cashDue (≥ 0 เสมอ ไม่งั้นบิลถูกปฏิเสธก่อนหน้านี้)
   * ไม่ persist ลง DB (ไม่มี migration รอบนี้) — ใช้แสดงผล/ยืนยันเท่านั้น
   */
  cash?: { cashDue: string; cashReceived: string; changeAmount: string };
  negativeStockProductIds: string[];
  /** แต้มที่ให้จากบิลนี้ (0 = ร้านปิดใช้แต้ม / ไม่มีสมาชิก / ยอดไม่ถึง 1 แต้ม) */
  pointsEarned?: number;
  memberPoints?: number;  /** ส่วนลดแคมเปญที่ apply ไป (0074) — undefined เมื่อไม่ได้ใช้ */
  campaign?: { name: string; discountAmount: string; subtotalBefore: string };
  /** Gift Voucher ที่ใช้ในบิลนี้ (0094) — undefined เมื่อไม่ได้ใช้ */
  voucher?: {
    publicCode: string;
    campaignName: string;
    discountAmount: string;
    subtotalBefore: string;
  };
};

export type PosCategory = {
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
};

export type PosProductPublic = {
  id: string;
  name: string;
  sellPrice: string;
  trackStock: boolean;
  stockQty: string;
  categoryId: string | null;
  unit: string | null;
  imageUrl: string | null;
  /** Modifier groups attached to this product (ordered). */
  modifierGroupIds?: string[];
  isActive?: boolean;
  /** D4 (0116) — รหัสสินค้า · มีเฉพาะ catalog ของร้าน ไม่มีในเมนูที่ลูกค้าเห็น */
  sku?: string | null;
  /** Only present when GET ?includeCost=1 (products management). Never on sell catalog. */
  costPrice?: string;
};

export type PosProduct = PosProductPublic & {
  costPrice: string;
  isActive: boolean;
  sortOrder: number;
};

export type PosCatalog = {
  categories: PosCategory[];
  products: PosProductPublic[];
  modifierGroups: PosModifierGroup[];
};
