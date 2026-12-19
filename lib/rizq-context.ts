export function recentRizqQuestions(messages: ReadonlyArray<{
  role: string;
  content: string | null;
  imageThumb?: string | null;
}>): string[] {
  return messages
    .flatMap(({ role, content, imageThumb }) => {
      const question = role === "user" && !imageThumb ? content?.trim() : undefined;
      return question ? [question.slice(0, 500)] : [];
    })
    .slice(-4);
}

const FOLLOW_UP_PERIODS = {
  วันนี้: "today",
  เดือนนี้: "month",
  เดือนที่แล้ว: "unsupported",
  เมื่อวาน: "unsupported",
  ทั้งงาน: "event",
  ทั้งหมด: "all",
  "7": "last_7",
  "30": "last_30",
} as const;

export function getRizqFollowUpPeriod(text: string) {
  const match = /^(?:แล้ว\s*)?(?:(วันนี้|เดือนนี้|เดือนที่แล้ว|เมื่อวาน|ทั้งงาน|ทั้งหมด)|(?:ช่วง\s*)?(7|30)\s*วัน(?:ที่ผ่านมา)?)\s*(?:(?:ล่ะ|ละ)\s*)?(?:ครับ|ค่ะ|คะ)?\s*[?？]*$/u.exec(text.trim());
  if (!match) return undefined;
  const period = (match[1] ?? match[2]) as keyof typeof FOLLOW_UP_PERIODS;
  return FOLLOW_UP_PERIODS[period];
}

export const RIZQ_CLARIFY_METRIC = "ต้องการดูตัวเลขอะไรในช่วงนั้นครับ เช่น รายรับ รายจ่าย หรือกำไร";
export const RIZQ_UNSUPPORTED_PERIOD = "Rizq ยังสรุปยอดสำหรับช่วงเวลาที่ขอไม่ได้ครับ ลองถามยอดวันนี้หรือเดือนนี้ได้เลย";

export const RIZQ_HISTORY_PROMPT =
  "ตอบเฉพาะข้อความล่าสุด ใช้ข้อความก่อนหน้าเพื่อเข้าใจว่าผู้ใช้ถามอะไรเท่านั้น ถ้าคำถามใหม่ระบุแค่ช่วงเวลา ให้ใช้หัวข้อการเงินเดิมที่ยังชัดเจนและเปลี่ยนเฉพาะช่วงเวลา ถ้าหัวข้อหรือช่วงเวลาไม่ชัด ให้ถามกลับ ถ้าช่วงเวลาที่ขอไม่อยู่ในเครื่องมือ ให้แจ้งข้อจำกัด ห้ามแทนด้วยช่วงอื่น ห้ามเดาตัวเลข และห้ามบันทึกรายการจากข้อความเก่า";

/** C6 · น้ำเสียงเดียวทุกโหมด (THEFEEM เลือก 'ครับ' 19 ธ.ค. 2569) */
export const RIZQ_TONE_PROMPT =
  "เมื่อตอบเป็นข้อความหรือถามกลับ: ภาษาไทยสุภาพ สั้น ลงท้ายด้วย 'ครับ' เสมอ ห้ามใช้ 'ค่ะ' หรือ 'คะ'\n";
