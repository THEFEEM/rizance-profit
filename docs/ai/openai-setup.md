# OpenAI (Rizq AI) — Setup, Security & Cost Controls

> อัปเดต 2026-10-28 · model ID ตรวจจากเอกสารทางการ https://developers.openai.com/api/docs/models (เปิดอ่าน 2026-10-28)

## 1. สถาปัตยกรรม

```
ChatView (client) ──POST──> /api/chat · /api/chat/scan · /api/booth/[id]/chat · /api/personal/chat(/scan) · /api/ai/scan-slip
                              │ auth (session) → validate → input limits → rate limit ต่อผู้ใช้ → token budget
                              ▼
        lib/ai-chat · lib/booth-ai-chat · lib/personal-ai-chat · lib/ai-slip   (prompt + tool schema + parse ผลลัพธ์)
                              ▼
        lib/ai/openai-client.ts  (server-only · Responses API · store:false · timeout/retry · error classification)
                              ▼
        lib/ai/openai-config.ts  (env → model · limits · reasoning effort · classifyAiError)
```

- **ตัวเลขการเงินไม่ได้มาจาก model:** model ทำหน้าที่เลือก tool (`record_entry`, `get_financial_summary` ฯลฯ) และดึงข้อมูลจากข้อความ/รูปเท่านั้น ยอดรายรับ รายจ่าย กำไร และเงินคงเหลือคำนวณจาก DB แล้วจัดรูปด้วย template (`lib/rizq-summary.ts`, `formatBoothSummaryAnswer`, `formatPersonalSummaryAnswer`) ค่าที่ model ส่งกลับ (หมวด วันที่ ช่องทางจ่าย) ถูกตรวจซ้ำฝั่ง server ก่อนบันทึก
- **ข้อมูลที่ส่งไป OpenAI:** ข้อความที่ผู้ใช้พิมพ์ วันที่วันนี้ รายชื่อหมวด ชื่อบูธ caption และรูปสลิป/ใบเสร็จ ไม่ส่งอีเมล user id ประวัติแชท หรือยอดเงินในบัญชี
- `store: false` — ไม่ให้ OpenAI เก็บ response ไว้ดึงภายหลัง (การเก็บข้อมูลเพื่อ abuse monitoring เป็นไปตามนโยบายของ OpenAI)

## 2. Environment variables (server-only)

| ตัวแปร | บังคับ | ความหมาย |
|---|---|---|
| `OPENAI_API_KEY` | ✔ | API key — **ห้ามใช้ prefix `NEXT_PUBLIC_`** · ห้าม commit · แยก key ต่อ environment |
| `OPENAI_MODEL` | ✔ | model หลัก (primary tier: งานวิเคราะห์/อธิบายผลในอนาคต) |
| `OPENAI_MODEL_ROUTINE` | – | model สำหรับงาน routine: parse แชท, อ่านสลิป/ใบเสร็จ · ไม่ตั้ง = ใช้ `OPENAI_MODEL` |
| `OPENAI_REASONING_EFFORT` | – | ค่าเริ่มต้น `low` · ค่าที่รับ: none, minimal, low, medium, high, xhigh · `off` = ไม่ส่งพารามิเตอร์ |

**ไม่ได้ตั้ง key หรือ model:** AI ถูกปิดแบบปลอดภัย แชทตอบ "Rizq ยังไม่พร้อม" และการสแกนตอบ "ระบบอ่านสลิปใช้งานไม่ได้ชั่วคราว…" โดยไม่มี hard-coded fallback model

**ค่าที่ตั้งใน `.env.local` ตอนนี้:** `OPENAI_MODEL=gpt-6.1-sol`, `OPENAI_MODEL_ROUTINE=gpt-6-luna`

| Model ID (เอกสารทางการ 2026-10-28) | บทบาท | Input / Output ต่อ 1M tokens |
|---|---|---|
| `gpt-6-astra` | Flagship ล่าสุด | $10 / $50 |
| `gpt-6.1-sol` | ใกล้เคียง Astra ราคาต่ำกว่า | $2 / $10 |
| `gpt-6-luna` | ประหยัดสุด และเป็นตัวแทนอย่างเป็นทางการของ `gpt-4.1-mini` ซึ่งถูกปิดวันที่ 14 ม.ค. 2027 | $0.1 / $0.5 |

ทั้งสามรุ่นต้องใช้ Responses API เพื่อเรียก tool และไม่รองรับ reasoning `none` (ยกเว้น Luna) จึงตั้งค่าเริ่มต้นเป็น `low`
สลับ model ได้ด้วยการแก้ env เท่านั้น ไม่ต้องแก้โค้ด แต่ต้องตรวจ model ID ที่หน้า Models ก่อนทุกครั้ง

## 3. ขอ API key

1. เข้า https://platform.openai.com/api-keys ด้วยบัญชีองค์กรหรือ project ที่จะใช้ (บิล API **แยกจาก ChatGPT subscription**)
2. สร้าง key แยกสำหรับ development และ production (ควรแยก project ด้วย)
3. ตั้ง spend limit หรือ spend alert ของ organization/project ที่ OpenAI platform (ดู https://developers.openai.com/api/docs/guides/spend-limits) เมื่อถึง hard limit คำขอจะได้ 429 และแอปจะแสดงข้อความ "ระบบมีปัญหา/ใช้งานไม่ได้ชั่วคราว"
4. ใส่ key ใน `.env.local` (local) หรือ Vercel → Project → Settings → Environment Variables (Production/Preview แยกกัน) **ห้ามเปิด "Expose to browser" และห้ามตั้งชื่อเป็น `NEXT_PUBLIC_*`**

> **ข้อจำกัด:** แอปไม่ได้คุมวงเงินฝั่ง OpenAI วงเงินต้องตั้งที่ OpenAI platform ส่วน token budget ใน Rizance (`lib/token-budget.ts`) เป็นโควตาต่อผู้ใช้ตามแพ็ก ใช้ค่าประมาณคงที่ต่อการเรียก (rizq_chat 1,500 · scan_slip 800) ไม่ใช่ usage จริง

## 4. Cost & safety controls ในโค้ด

| Control | ค่า | ที่อยู่ |
|---|---|---|
| Auth | session ของผู้ใช้ทุก endpoint (personal ต้องผ่าน `personalApiGuard` ก่อน) | routes |
| Input limits | ข้อความ ≤ 1,000 ตัวอักษร · caption ≤ 300 · รูป base64 ≤ 6,000,000 ตัวอักษร · ตรวจ**ก่อน**บันทึกข้อความและหัก token | `lib/ai/input-limits.ts` |
| Rate limit | 20 requests/นาที/ผู้ใช้ (in-memory ต่อ instance) → 429 `rate_limited` | `lib/rate-limit.ts` `aiRateLimitExceeded` |
| Token budget | โควตารายเดือนตามแพ็ก → 429 `quota_exceeded` (รวม `/api/ai/scan-slip` ซึ่งเดิมไม่มี) | `lib/token-budget.ts` |
| max_output_tokens | chat 2,000 · slip 2,000 · receipt 4,000 · analysis 4,000 (รวม reasoning tokens) | `AI_TASK_LIMITS` |
| Timeout ต่อ attempt | chat 20s · slip 45s · receipt 60s · analysis 60s | `AI_TASK_LIMITS` |
| Retry | สูงสุด 1 ครั้ง (SDK retry เฉพาะ error ชั่วคราว) — ไม่มี retry ไม่จำกัด | `AI_MAX_RETRIES` |
| Model selection | จาก env เท่านั้น — client เลือก model ไม่ได้ | `resolveModel` |
| Error handling | จัดประเภท: not_configured · auth · forbidden · model_unavailable · insufficient_quota · rate_limited · timeout · connection · bad_request · upstream · incomplete | `classifyAiError` |
| Logging | `[ai] openai request failed {task, model, kind, status, code, requestId}` — ไม่มี key, prompt, รูป หรือ message ดิบ | `lib/ai/openai-client.ts` |

## 5. ทดสอบ

```bash
# Unit/integration (ไม่มี network, ไม่มี DB, ใช้ fake upstream)
npm run test:openai

# Real API smoke test — ต้องมี key จริงใน .env.local และยืนยันด้วย --confirm
# โหลดเฉพาะ OPENAI_* · ลบ DATABASE_URL ออกจาก process · ~4 requests
npm run smoke:openai -- --confirm
```

> ⚠️ อย่ารัน `npm run dev` เพื่อทดสอบ AI จนกว่า `.env.local` จะชี้ DB local — ปัจจุบัน `DATABASE_URL` ชี้ Production และ `STRIPE_SECRET_KEY` เป็น LIVE (ดู `docs/audit/rizance-release-gates.md` G0)

## 6. Monitoring

- OpenAI platform → Usage: ดูค่าใช้จ่ายและ tokens แยกตาม project หรือ model
- Rate limits ของ project/tier: https://platform.openai.com/settings/organization/limits
- Vercel logs: ค้น `[ai] openai request failed` แล้วดู `kind`
  - `auth`: key ผิดหรือถูก revoke
  - `model_unavailable` หรือ `forbidden`: project ไม่มีสิทธิ์ใช้ model หรือ ID ผิด
  - `insufficient_quota`: วงเงินหมดหรือชน hard limit
  - `rate_limited`: โดนจำกัดชั่วคราว
- `requestId` ใช้อ้างอิงเวลาติดต่อ OpenAI support
- ติดตามประกาศ deprecation: https://developers.openai.com/api/docs/deprecations

## 7. Deploy checklist (Vercel)

1. ตั้ง `OPENAI_API_KEY` (key ของ production), `OPENAI_MODEL`, `OPENAI_MODEL_ROUTINE` ใน Production และตั้ง Preview แยก **ก่อน** deploy โค้ดนี้ ถ้าไม่ตั้ง AI บน Production จะปิดตัวเอง
2. ตั้ง spend limit หรือ alert ที่ OpenAI platform
3. หลัง deploy: ส่งข้อความทดสอบ 1 ครั้งด้วยบัญชีทดสอบ แล้วตรวจ log ว่าไม่มี `[ai] openai request failed`
4. Rollback: Vercel instant rollback ได้ทันที เพราะโค้ดเดิมใช้ `gpt-4.1-mini` ผ่าน Chat Completions และไม่ต้องใช้ env ใหม่ แต่ model นั้นจะปิดวันที่ 14 ม.ค. 2027
