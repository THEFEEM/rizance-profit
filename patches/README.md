# patches/repo-unreleased-ai-ui.patch

งานใน `main` (ก.ย.–พ.ย. 2569 · ไม่เคยอยู่ใน release ไหน) ที่**ชนกับ prod (pos-table-rounds-qa)** —
THEFEEM เลือก "ใช้ของ QA ในไฟล์ที่ชน เก็บงาน repo เป็น patch" (19 ธ.ค. 2569)

| กลุ่ม | ไฟล์ | ฝั่ง prod (QA) มี | ฝั่ง repo (patch) มี |
|---|---|---|---|
| AI ของ Rizq | `lib/ai-chat.ts`, `lib/booth-ai-chat.ts`, `lib/personal-ai-chat.ts`, `lib/ai-slip.ts`, `lib/*-chat-scan.ts`, `lib/rizq-summary.ts`, `app/api/**/chat*`, `app/api/ai/scan-slip` + ใหม่ `lib/ai/*`, `lib/free-preview-reply.ts`, สคริปต์/เทส OpenAI | follow-up คำถาม (`rizq-context`), `income_by_method`, AI credit (0105) | Responses API (`lib/ai/openai-client`), input limits, `food_cost`, `business_advice`, เลือกเดือน `YYYY-MM`, ประวัติแชทร้าน |
| UI | `components/landing/HeroSection.tsx`, `components/stats/RegularStatsSummary.tsx`, `components/entry/ShopEntryForm.tsx`, `AmountPadSection.tsx`, `ShopCategoryPicker.tsx` | ดีไซน์ที่ขึ้นจริง | ดีไซน์ใหม่อีกทาง (Hero demo น้ำแข็ง, สถิติหุ้นส่วน ฯลฯ) |

- patch = `git diff wip/repo-unreleased backup/pre-qa-merge-20261219 -- <ไฟล์ข้างบน>`
  `git apply` แล้วจะ**ทับ**ฟีเจอร์ prod ในไฟล์เหล่านั้น — ใช้เป็นต้นฉบับอ้างอิงตอนรวมฟีเจอร์ทีละไฟล์ ไม่ใช่ apply ทั้งก้อน
- ต้นฉบับครบทุกไฟล์อยู่ที่ branch `backup/pre-qa-merge-20261219`
  (`git show backup/pre-qa-merge-20261219:lib/ai-chat.ts`)
- แนะนำทำหลัง 26 ธ.ค.: รวม AI ทีละ intent + เทส Rizq ใหม่ทั้งชุด (`npm run test:openai` อยู่ใน patch)
