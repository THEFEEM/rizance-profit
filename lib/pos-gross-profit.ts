import { pool } from "@/lib/db";

/**
 * B1 (T2 · demo-1226) — กำไรขั้นต้นจาก POS = ยอดขาย POS − ต้นทุนสินค้า (snapshot ตอนขาย)
 *
 * คิดตอนอ่าน ไม่เก็บในคอลัมน์ · เงินเป็น NUMERIC คืนเป็น string (ห้าม float)
 * ยอดขาย = pos_bills.total_amount (หลังส่วนลด) ของบิล paid · บิลที่ยกเลิก (voided) ไม่นับ
 * ต้นทุน = SUM(pos_bill_items.line_cost) ที่บันทึกตอนปิดบิล
 *
 * ⚠️ ตัวเลขนี้ "แยก" จาก "รายรับหักรายจ่าย" (income − expense) ที่ใช้คิดส่วนแบ่งหุ้นส่วน/ยอดถอนกำไร
 *    ไม่เอาไปหักซ้ำ — ค่าวัตถุดิบที่ซื้อเข้าร้านลงเป็นรายจ่ายอยู่แล้ว (THEFEEM ตัดสิน 19 ธ.ค. 2569)
 */
export type PosGrossProfit = {
  bills: number;
  sales: string;
  cost: string;
  gross: string;
  /** บิลที่มีสินค้าต้นทุน 0 อย่างน้อย 1 รายการ → กำไรขั้นต้นอาจสูงกว่าจริง */
  billsMissingCost: number;
};

export async function posGrossProfit(
  userId: string,
  start: string,
  end: string,
): Promise<PosGrossProfit> {
  const { rows } = await pool.query<{
    bills: number;
    sales: string;
    cost: string;
    gross: string;
    bills_missing_cost: number;
  }>(
    `SELECT COUNT(*)::int AS bills,
            COALESCE(SUM(b.total_amount), 0)::numeric(14,2)::text AS sales,
            COALESCE(SUM(c.cost), 0)::numeric(14,2)::text AS cost,
            (COALESCE(SUM(b.total_amount), 0) - COALESCE(SUM(c.cost), 0))::numeric(14,2)::text AS gross,
            COUNT(*) FILTER (WHERE c.missing > 0)::int AS bills_missing_cost
     FROM pos_bills b
     LEFT JOIN LATERAL (
       SELECT SUM(i.line_cost) AS cost,
              COUNT(*) FILTER (WHERE i.unit_cost_price = 0) AS missing
       FROM pos_bill_items i WHERE i.bill_id = b.id
     ) c ON true
     WHERE b.user_id = $1 AND b.status = 'paid'
       AND b.entry_date >= $2::date AND b.entry_date <= $3::date`,
    [userId, start, end],
  );
  const r = rows[0];
  return {
    bills: r?.bills ?? 0,
    sales: r?.sales ?? "0.00",
    cost: r?.cost ?? "0.00",
    gross: r?.gross ?? "0.00",
    billsMissingCost: r?.bills_missing_cost ?? 0,
  };
}
