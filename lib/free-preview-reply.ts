import { periodRange } from "@/lib/date";
import { formatMoney } from "@/lib/format";
import { periodIncomeByCashTransfer } from "@/lib/queries";
import { formatFinancialAnswer, getFinancialContext } from "@/lib/rizq-summary";

/** Deterministic, read-only answers for a preview with no model budget. */
export async function freePreviewReply(userId: string, question: string) {
  const text = question.trim().replace(/[?？]+$/, "").trim();
  if (/^(วันนี้รับเงินเท่าไร|วันนี้รับเงินเท่าไหร่|เงินสดกับเงินโอนวันนี้|สรุปเงินสดและเงินโอนวันนี้)$/.test(text)) {
    const { start, end } = periodRange("today");
    const totals = await periodIncomeByCashTransfer(userId, start, end);
    return `เงินเข้าวันนี้จากรายการที่บันทึก\nเงินสด ฿${formatMoney(totals.cashIncome)}\nเงินโอน ฿${formatMoney(totals.transferIncome)}`;
  }
  if (/^(food\s*cost|ฟู้ดคอสต์|ต้นทุนอาหาร)(เดือนนี้)?(เท่าไร|เท่าไหร่)?$/i.test(text.replace(/\s/g, ""))) {
    return formatFinancialAnswer(await getFinancialContext(userId, "month", "food_cost"), "month");
  }
  return "Rizq รุ่นทดลองฟรีอ่านยอดจากสมุดร้านได้ ลองพิมพ์ “เงินสดกับเงินโอนวันนี้” หรือ “Food Cost เดือนนี้” หากต้องการจดรายการ ให้กดปุ่ม ＋";
}
