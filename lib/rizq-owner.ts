import { pool } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { CapitalWithdrawalLimitError, createCapitalTx, withdrawalLimitMessage } from "@/lib/shop-capital-queries";
import {
  ProfitWithdrawalLimitError,
  ShopOnHandInsufficientError,
  createProfitWithdrawal,
} from "@/lib/shop-profit-withdrawal-queries";
import { getMemberProfitWithdrawable } from "@/lib/shop-profit-withdrawable";
import type { ChatOwnerChoiceCardData, ChatOwnerTxCardData } from "@/lib/chat-types";

/**
 * C9 (T8 · demo-1226) — บันทึกเงินเจ้าของจาก Rizq ผ่านระบบหุ้นส่วนเดิม (ไม่มีตาราง/สูตรใหม่)
 *   invest   → createCapitalTx(contribution)  ลงบัญชีคู่ Dr เงินสด/ธนาคาร · Cr ทุนเจ้าของ
 *   withdraw → createProfitWithdrawal         หักเงินคงเหลือ · ไม่เกินส่วนแบ่งกำไรที่ถอนได้ · ไม่เกินเงินที่มี
 * ทั้งสองเปิด transaction ของตัวเอง — เรียกจาก request กดยืนยันเท่านั้น (ห้ามเรียกซ้อนใน transaction เครดิต AI)
 */
export type OwnerTxResult = { ok: true; card: ChatOwnerTxCardData } | { ok: false; code: string; message: string };

export async function executeOwnerTx(
  userId: string,
  pending: ChatOwnerChoiceCardData["pending"],
  memberId: string,
  memberName: string,
  paymentMethod: "cash" | "transfer",
): Promise<OwnerTxResult> {
  const amount = Number(pending.amount);
  if (!/^\d+(\.\d{1,2})?$/.test(pending.amount) || !(amount > 0)) {
    return { ok: false, code: "invalid_card", message: `ยอดในการ์ดไม่ถูกต้อง (${pending.amount})` };
  }
  const note = pending.note ?? (pending.direction === "withdraw" ? "ใช้ส่วนตัว (Rizq)" : "ลงทุนเพิ่ม (Rizq)");

  try {
    if (pending.direction === "invest") {
      await createCapitalTx(userId, {
        memberId,
        amount,
        direction: "contribution",
        note,
        entryDate: pending.entryDate,
        paymentMethod,
      });
    } else {
      const share = await getMemberProfitWithdrawable(userId, memberId);
      if (!share) {
        return {
          ok: false,
          code: "no_share",
          message: `${memberName} ยังไม่มีเงินลงทุนในร้าน จึงยังไม่มีส่วนแบ่งกำไรให้ถอนครับ (ใส่เงินลงทุนที่ ตั้งค่า › หุ้นส่วน)`,
        };
      }
      await createProfitWithdrawal(
        userId,
        { memberId, amount, paymentMethod, note, entryDate: pending.entryDate },
        share.accumulatedShare,
      );
    }
  } catch (err) {
    if (err instanceof ProfitWithdrawalLimitError) {
      return {
        ok: false,
        code: "withdraw_limit",
        message: `${memberName} ถอนได้ไม่เกิน ${formatMoney(err.maxAmount)} (ส่วนแบ่งกำไรที่เหลือ) ยังไม่ได้บันทึกครับ`,
      };
    }
    if (err instanceof ShopOnHandInsufficientError) {
      return {
        ok: false,
        code: "on_hand_insufficient",
        message: `${paymentMethod === "cash" ? "เงินสด" : "เงินโอน"}ในร้านมีไม่พอ (มี ${formatMoney(err.maxAmount)}) ยังไม่ได้บันทึกครับ`,
      };
    }
    if (err instanceof CapitalWithdrawalLimitError) {
      return { ok: false, code: "capital_limit", message: withdrawalLimitMessage(err.maxAmount) };
    }
    if (err instanceof Error && err.message === "Member not found") {
      return { ok: false, code: "member_not_found", message: "ไม่พบหุ้นส่วนคนนี้แล้ว ลองพิมพ์ใหม่ครับ" };
    }
    throw err;
  }

  return {
    ok: true,
    card: {
      cardType: "owner_tx",
      direction: pending.direction,
      amount: pending.amount,
      paymentMethod,
      memberName,
      note,
      entryDate: pending.entryDate,
    },
  };
}

/** สมาชิกนี้เป็นของร้านนี้จริงไหม (การ์ดเก็บรายชื่อไว้ตอนถาม แต่ตรวจกับ DB อีกชั้น) */
export async function memberNameIfOwned(userId: string, memberId: string): Promise<string | null> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT name FROM shop_members WHERE id = $1 AND user_id = $2`,
    [memberId, userId],
  );
  return rows[0]?.name ?? null;
}
