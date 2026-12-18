/**
 * เพดาน input ของ endpoint ที่เรียก AI — ตรวจ "ก่อน" บันทึกข้อความและก่อนหัก token
 * pure module (ไม่ import next/server) เพื่อ unit test ได้
 */

export const AI_INPUT_LIMITS = {
  /** ข้อความแชท Rizq (หลัง trim) — ใช้งานจริงเป็นประโยคสั้น เช่น "ซื้อกาแฟ 100" */
  chatTextMaxChars: 1_000,
  /** caption ที่แนบกับรูปสลิป/ใบเสร็จ */
  captionMaxChars: 300,
  /** base64 ของรูป (~4.5 MB binary) — client ย่อรูปเหลือ ≤1568px ก่อนส่งอยู่แล้ว */
  imageBase64MaxChars: 6_000_000,
} as const;

export type AiInputViolation = {
  status: 400;
  code: "text_too_long" | "caption_too_long" | "image_too_large";
  message: string;
};

export function checkChatText(text: string): AiInputViolation | null {
  if (text.length > AI_INPUT_LIMITS.chatTextMaxChars) {
    return {
      status: 400,
      code: "text_too_long",
      message: `ข้อความยาวเกินไป (สูงสุด ${AI_INPUT_LIMITS.chatTextMaxChars.toLocaleString("en-US")} ตัวอักษร)`,
    };
  }
  return null;
}

export function checkImageInput(input: { imageBase64: string; caption?: unknown }): AiInputViolation | null {
  if (input.imageBase64.length > AI_INPUT_LIMITS.imageBase64MaxChars) {
    return {
      status: 400,
      code: "image_too_large",
      message: "รูปมีขนาดใหญ่เกินไป ลองถ่ายใหม่หรือลดขนาดรูปก่อนส่ง",
    };
  }
  if (typeof input.caption === "string" && input.caption.trim().length > AI_INPUT_LIMITS.captionMaxChars) {
    return {
      status: 400,
      code: "caption_too_long",
      message: `คำอธิบายรูปยาวเกินไป (สูงสุด ${AI_INPUT_LIMITS.captionMaxChars} ตัวอักษร)`,
    };
  }
  return null;
}

export const AI_RATE_LIMIT_MESSAGE = "ส่งถี่เกินไป กรุณารอสักครู่แล้วลองใหม่";

/** ใช้เมื่อเรียก AI ไม่สำเร็จ (ไม่ได้ตั้งค่า / key ผิด / upstream ล่ม) — แยกจาก "อ่านสลิปไม่ชัด" */
export const AI_SCAN_UNAVAILABLE_MESSAGE =
  "ระบบอ่านสลิปใช้งานไม่ได้ชั่วคราว ลองใหม่อีกครั้งภายหลัง หรือพิมพ์รายการเองได้ค่ะ";
