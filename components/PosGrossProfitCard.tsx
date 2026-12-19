import { formatMoney } from "@/lib/money";
import type { PosGrossProfit } from "@/lib/pos-gross-profit";

/**
 * B1 (T2) — การ์ด "กำไรขั้นต้นจาก POS" = ยอดขาย POS − ต้นทุนสินค้า
 * แสดงเฉพาะร้านที่มีบิล POS ในช่วงนั้น · ตัวเลขทั้งหมดมาจาก server (NUMERIC string)
 */
export function PosGrossProfitCard({
  data,
  currency = "THB",
  periodLabel,
}: {
  data: PosGrossProfit;
  currency?: string;
  periodLabel: string;
}) {
  if (data.bills === 0) return null;
  const negative = data.gross.trim().startsWith("-");
  return (
    <section className="px-4 pt-3">
      <div className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card px-[18px] py-4">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[11px] text-rz-hint">กำไรขั้นต้นจาก POS · {periodLabel}</p>
          <p className="text-[11px] text-rz-hint">{data.bills.toLocaleString("th-TH")} บิล</p>
        </div>
        <p
          className={`rz-tabular mt-1 break-all text-2xl font-medium leading-tight ${negative ? "text-rz-red" : "text-rz-green"}`}
        >
          {formatMoney(data.gross, currency)}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-x-4 text-xs text-rz-muted">
          <p>
            ยอดขาย POS <span className="rz-tabular text-rz-text">{formatMoney(data.sales, currency)}</span>
          </p>
          <p>
            ต้นทุนสินค้า <span className="rz-tabular text-rz-text">{formatMoney(data.cost, currency)}</span>
          </p>
        </div>
        {data.billsMissingCost > 0 ? (
          <p className="mt-2 text-[11px] text-rz-amber">
            มี {data.billsMissingCost.toLocaleString("th-TH")} บิลที่สินค้ายังไม่ใส่ต้นทุน — กำไรขั้นต้นอาจสูงกว่าจริง
            (ใส่ต้นทุนได้ที่ POS › สินค้า)
          </p>
        ) : null}
      </div>
    </section>
  );
}
