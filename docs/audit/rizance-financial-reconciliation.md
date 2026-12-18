# RIZANCE — Financial Correctness & Reconciliation (Audit B)

> วันที่ 2026-10-19 · `main` @ `01260db` + working tree (A-3.4 ไม่เกี่ยวกับ ledger) · Read-only
> เอกสารนี้ **ไม่เปลี่ยนนิยาม metric และไม่ backfill ข้อมูล** — บันทึกสิ่งที่ระบบทำอยู่จริง, จุดที่ไม่สอดคล้อง และ test cases สำหรับ reconciliation suite
> Status: Confirmed = อ่านเส้นทางโค้ดครบ (ไม่ได้รันกับ DB) · Suspected = ต้องมี test/ข้อมูลยืนยัน

## 1. ข้อเท็จจริงพื้นฐาน

- วันที่เป็น `DATE` string ใน Asia/Bangkok (`APP_TZ`, `lib/date.ts:5`; type parser 1082 ใน `lib/db.ts`)
- ช่วงเวลา inclusive `[start, end]`; month range ใช้ end แบบ exclusive
- เงินเป็น `NUMERIC` อ่านเป็น string แล้วรวมเป็น integer cents (`lib/money.ts`) — ยกเว้นบาง report (FIN-18)
- `journal_entries`/`journal_lines` ถูก **เขียนอย่างเดียว** ไม่มีหน้าจอใดอ่าน (`lib/pos-admin-queries.ts:44` แค่ลบ) → ตัวเลขทุกตัวที่ผู้ใช้เห็นมาจาก operational tables
- Profit ทั้งหมดเป็น **cash-basis**: income − expense โดยไม่มี inventory/COGS adjustment

## 2. Money flows (ทางที่เงินเข้า ledger)

| Flow | ตารางที่เขียน | Function (file:line) | Journal |
|---|---|---|---|
| Manual รายรับ/รายจ่ายร้าน | `income_entries` / `expense_entries` (`is_advance`, `payer_kind`) | `createIncome` `lib/queries.ts:244` · `createExpense` :323 | ไม่ |
| AI chat (ร้าน) | ตารางเดียวกัน | `app/api/chat/route.ts:55-96` | ไม่ |
| AI receipt confirm (ร้าน) | `expense_entries` | `app/api/chat/[messageId]/confirm-receipt/route.ts:38-57` | ไม่ |
| POS close-bill | `pos_bills`, items, payments, `income_entries` (1 แถวต่อ cash/transfer bucket, category `storefront`, note `POS <billNo>`) | `closePosBill` `lib/pos-close-bill-queries.ts:307`, insert :784-802 | ใช่ `postPosBillJournal` :848 |
| POS void | soft-void income (`voided_at`) + reverse journal | `voidPosBill` `lib/pos-bill-queries.ts:247,320-344` | Reversal |
| โอน เงินสด ↔ ธนาคาร | `money_transfers` | `createTransfer` `lib/queries.ts:460` | ใช่ |
| ลงทุน/ถอนทุน | `capital_transactions` แล้ว copy ยอดรวมไป `shop_members.investment_amount` | `createCapitalTx` `lib/shop-capital-queries.ts:180` | ใช่ |
| ถอนกำไร | `profit_withdrawals` | `lib/shop-profit-withdrawal-queries.ts:146` | ไม่ |
| จ่ายคืนเจ้าหนี้ (ร้าน/บูธ) | `creditor_repayments` **+ expense row ใหม่** | `lib/creditor-repayment-queries.ts:174-198` · `lib/booth-creditor-repayment-queries.ts:108-139` | ไม่ |
| ใบซื้อสต็อก | `stock_purchases`, items, stock + expense `materials` | `lib/stock-purchase-queries.ts:229,359-389` | ไม่ |
| เติมวัตถุดิบ ("ไปตลาด") | expense `materials` วันที่ calendar `today()` | `lib/pos-ingredient-queries.ts:677-690,899-912` | ไม่ |
| Payroll posting | expense `wage` เป็น `cash` เสมอ ลงวันปลายงวด | `lib/hr-payroll-queries.ts:822-830` | ไม่ |
| ปิดยอดเงินสดรายวัน | expense (cash) + `cash_movements` | `lib/daily-cash-queries.ts:391-447` | ไม่ |
| รายรับ/รายจ่ายบูธ | `booth_income_entries` / `booth_expense_entries` | `lib/booth-queries.ts:393,553` | ไม่ |
| AI chat/scan/confirm บูธ | ตารางบูธ — **ไม่เก็บ payment method** | `app/api/booth/[boothId]/chat/route.ts:106`; `booth-chat-scan.ts:147`; confirm-receipt :62-77 | ไม่ |
| Overheads/recipes/menu cost | `overheads`, `ingredients.avg_cost` → `cost_price` (trigger 0076) | `lib/pricing-queries.ts:322+` | ใช้วางแผนเท่านั้น |

## 3. Metric dictionary (ตามที่ implement จริง)

| Metric (ป้ายใน UI) | นิยามที่ implement | Filters | Date basis | หลักฐาน | ผู้ใช้ตัวเลข |
|---|---|---|---|---|---|
| รายรับร้าน ("รายรับ", "ยอดขาย") | SUM income ทุก category | `voided_at IS NULL` | entry_date ในช่วง | `lib/queries.ts:599-629`, :568, :814 | Today, Stats, Monthly, Rizq |
| รายจ่ายร้าน | SUM expense ทุกแถว (รวม advance, stock purchase, payroll, repayment) | ไม่มี | entry_date | `lib/queries.ts:607-611` | เหมือนข้างบน |
| กำไรร้าน ("กำไร") | income − expense (cash-basis) | ตามข้างบน | ช่วงเวลา | `lib/money.ts:52 computeProfit` | Today "กำไรเดือนนี้", Stats, Rizq |
| Category breakdown | group totals, ตัดกลุ่มศูนย์ | voided excluded | ช่วงเวลา | `lib/queries.ts:645-677` | Stats, Rizq |
| Fixed vs variable | จาก category (rent, wage, equipment = fixed) | — | ช่วงเวลา | `lib/queries.ts:753`; `lib/expense-categories.ts:58` | Stats |
| เงินสด/เงินโอนในร้าน (on-hand) | income + transfer in − expense (ไม่รวม advance) − transfer out − ถอนกำไร **ตลอดกาล** · **ไม่รวม** capital, `cash_movements`, opening balance | voided excluded; advance excluded | all-time | `lib/shop-on-hand.ts:17-42`; `lib/queries.ts:734-750` | Today, Rizq, guard ถอนกำไร/จ่ายคืน |
| กำไรที่ถอนได้ | กำไรตลอดกาล − capital รวม (คืนทุนก่อน) แบ่งตาม equity ปัดลง − ที่ถอนแล้ว, ต่ำสุด 0 | — | all-time | `lib/shop-split.ts:27-50`; `lib/booth-split.ts:248-295`; `lib/shop-profit-withdrawable.ts:8-59` | Today, Stats |
| กำไรบูธ | income − (expense + ค่าแรงสมาชิก) | ไม่มีแนวคิด void | ช่วงงาน | `lib/booth-queries.ts:867-914` | Booth Today, Summary |
| กำไรบูธรายวัน | income − expense **ไม่รวมค่าแรง** | วันงาน | รายวัน | `lib/booth-queries.ts:418,443` | Booth stats |
| เงินคงเหลือบูธ | budget + เงินลงทุนสมาชิก + income − expense ทั้งหมด (**รวม advance ที่คนอื่นจ่าย**) − ค่าแรง | — | all-time ของบูธ | `lib/booth-cash-on-hand.ts:12-45`; `BoothNetBalance.tsx:3` | Booth summary, guard จ่ายคืน |
| Combined summary | กำไรร้านในช่วง + net บูธในช่วง (**ไม่รวมค่าแรง**) | entry date ในทั้งช่วงและวันงาน | ช่วงเวลา | `lib/combined-summary.ts:15-30`; `lib/booth-queries.ts:836-863` | API เท่านั้น |
| Break-even (แก้ว) | ceil(overhead รายเดือน ÷ (ราคาขาย − ต้นทุนวัตถุดิบ)) ต่อสินค้า | จาก `overheads` ไม่ใช่ ledger | — | `lib/break-even.ts:27-34`; `lib/pricing-queries.ts:455` | Pricing |
| ยอดขาย POS | SUM บิล paid ตามวันที่บิล | status = paid | bill date | `lib/pos-summary-queries.ts:66-130` (รวมด้วย JS float :138-158) | POS dashboard |
| กำไรขั้นต้น POS | bill total − line cost (float) | paid/voided | bill date | `lib/pos-export-queries.ts:177,209` | **CSV export เท่านั้น** |
| Food-cost % | recipe qty × avg cost (float) | — | — | `lib/pos-menu-cost-queries.ts:128-155` | Menu cost |
| เงินสดที่ควรมีในลิ้นชัก | opening + POS cash − cash expense **ทั้งหมด** + cash in − ถอน | paid bills; **ไม่ตัด advance** | business date | `lib/daily-cash-queries.ts:132-175` | Cash closing |
| คำตอบ Rizq | เรียก summary/on-hand ชุดเดียวกัน; "ทั้งหมด" ใช้ 1970 → วันนี้ | เหมือนกัน | — | `lib/rizq-summary.ts:69-120,188-212` | Chat |
| Business date | วันที่ Bangkok − 1 วัน ถ้าชั่วโมง < cutoff ของร้าน | — | — | `lib/date.ts:47-57` | POS income, ใบซื้อ, cash closing |

## 4. Worked example

**สถานการณ์:** ซื้อสต็อก 5,000 (เงินสด) · ขาย 3,000 (เงินสด, ผ่าน POS) · ต้นทุนของที่ขาย (COGS) 1,200
**บัญชีที่ถูกต้อง (accrual):** เงินสด −2,000 · กำไรขั้นต้น 1,800 · สินค้าคงเหลือ 3,800

**ระบบบันทึกอย่างไร**
- ใบซื้อ: expense 5,000 `materials` cash ตาม business date · จำนวน/ต้นทุนเฉลี่ยวัตถุดิบเพิ่ม · **ไม่บันทึก inventory asset และไม่มี journal**
- POS sale: income 3,000 `storefront` cash · bill items เก็บ line cost 1,200 (จาก recipe) · journal: Dr Cash 3,000 / Cr Revenue 3,000 และ Dr COGS 1,200 / Cr Inventory 1,200 → เนื่องจากใบซื้อไม่เคย Dr Inventory ยอด Inventory ใน journal = **−1,200**

**แต่ละหน้าจอแสดง**

| หน้าจอ | แสดง |
|---|---|
| Today | "ยอดขายเดือนนี้" ฿3,000 · "กำไรเดือนนี้" **−฿2,000** · เงินสด −฿2,000 (ไม่มี opening balance เว้นแต่บันทึกเป็นรายรับ — FIN-2) |
| Stats | income 3,000 (cash 100%) · expense 5,000 (variable 100%, วัตถุดิบ) · profit −2,000 |
| Rizq | กำไร −2,000 · เงินคงเหลือ −2,000 |
| Profit split | ขาดทุน · ถอนได้ 0 |
| POS dashboard | ยอดขาย 3,000 (ไม่มีต้นทุน) |
| POS CSV export | ต้นทุน 1,200 · กำไรขั้นต้น **1,800** ← ที่เดียวที่เห็น |
| Cash closing | expected = opening − 2,000 |
| มูลค่าสินค้าคงเหลือ 3,800 | **ไม่แสดงเป็นตัวเงินที่ใดเลย** |

**ข้อสรุป:** −2,000 เป็นตัวเลข cash-basis ที่ **ถูกต้องในฐานะการเปลี่ยนแปลงของเงินสด** — "รายรับ − รายจ่าย" ไม่ได้ผิดในตัวเอง ปัญหาคือ (1) ป้าย "กำไร" ทำให้เจ้าของร้านเข้าใจว่าขาดทุนทั้งที่กำไรขั้นต้น +1,800 (2) on-hand เป็นยอดสะสมจากศูนย์โดยไม่มี opening balance → การตัดสินใจว่าจะแสดงกำไรขั้นต้น/สินค้าคงเหลือเป็น **product decision** (ดู §8) ไม่ใช่การแก้ bug

## 5. Reconciliation matrix

| สิ่งที่ควร reconcile กัน | โค้ดรับประกัน? | หลักฐาน |
|---|---|---|
| income งวด = Σ income categories (expense เช่นกัน) | Yes | filter เดียวกัน `queries.ts:607` vs :652 |
| cash income + transfer income = total income | Yes | DB constraint cash/transfer |
| fixed + variable = total expense | Yes | `queries.ts:753` |
| Σ daily series = period summary | Yes | filter เดียวกัน |
| "เดือนนี้" (Today) = ยอดหน้า Monthly | **No** | month-to-date หยุดที่วันนี้ vs ทั้งเดือน → future-dated rows ต่างกัน (`queries.ts:568` vs :839) |
| on-hand = opening + income − expense ± transfer ± capital − withdrawals | **No** | ไม่รวม capital, `cash_movements`, opening (FIN-4) |
| on-hand เงินสดร้าน ≈ expected cash ใน cash closing | **No** | แหล่งต่างกัน (บิล vs income rows), advance, drawer movements (FIN-12) |
| POS paid total = POS income rows | Yes ตอนเขียน / **No** หลังจากนั้น | income row ลบได้ (FIN-3) |
| bill total = line items = payments = journal revenue | Yes ตอนปิดบิล | `pos-close-bill-queries.ts:629-648`; DB ไม่ enforce ภายหลัง |
| เงินคงเหลือบูธ (UI) = booth on-hand | Yes | สูตรเดียวกัน |
| กำไรบูธ = Σ กำไรบูธรายวัน | **No** | รายวันไม่รวมค่าแรง |
| กำไรบูธใน combined = booth summary | **No** | combined ไม่รวมค่าแรง (FIN-11) |
| Σ capital ledger = `shop_members.investment_amount` | **No** | แก้ตรงได้ (FIN-14) |
| journal cash account = shop cash on-hand | **No** | journal ไม่ครบ (FIN-17) |
| Rizq = dashboard | Yes | function เดียวกัน |
| ยอดค้าง − ยอดคืน ≥ 0 ต่อเจ้าหนี้ | Yes ตอนเขียน / **No** หลัง rename | FIN-13 |

## 6. Findings

### Confirmed

**FIN-1 · P1 · จ่ายคืนเจ้าหนี้นับค่าใช้จ่ายซ้ำ** (spot-checked)
- หลักฐาน: `lib/creditor-repayment-queries.ts:190-198` INSERT `expense_entries … 'expense_misc'` ขณะที่ advance เดิม (`is_advance=true`) อยู่ใน expense แล้ว (`periodSummary` `lib/queries.ts:607-611` ไม่กรอง `is_advance`) · บูธทำเหมือนกัน (`lib/booth-creditor-repayment-queries.ts:126-139`) และ booth on-hand หัก advance ด้วย (`booth-cash-on-hand.ts:23-30`) → เงินบูธลดสองครั้ง · commit `1ea52c6` กลับทิศจากดีไซน์เดิมใน `0ba83fc` ที่ระบุว่า "repayment does NOT affect P&L"
- ผลกระทบ: กำไรต่ำกว่าจริงเท่ายอดที่จ่ายคืนทุกครั้ง
- ทำซ้ำ: advance 500 → จ่ายคืน 500 → expense งวด = 1,000
- แก้: แท็กแถว repayment และตัดออกจาก P&L (หรือเลิก insert) · ไม่หัก advance ซ้ำใน booth on-hand · เพิ่ม test
- รักษา: on-hand guard และ owed-amount limit · **ข้อมูลเดิม:** แถว repayment ที่มีอยู่ต้องตัดสินใจว่าจะ tag ย้อนหลังหรือไม่ (ต้องรีวิว migration)

**FIN-2 · P1 · เงินตั้งต้นร้านถูกบันทึกเป็นรายรับ** (spot-checked)
- หลักฐาน: `components/shop/CreateShopForm.tsx:114-129` POST `/api/income` `{category:"other_income", paymentMethod:"cash", note:"ยอดยกมา"}`
- ผลกระทบ: "ยอดขาย", "กำไร", กำไรตลอดกาล และกำไรที่ถอนได้ เกินจริง (เงินตั้งต้นกลายเป็น "กำไร" ที่ถอนได้)
- แก้: บันทึกเป็น opening balance/capital ไม่ใช่ income · ซ่อมแถว "ยอดยกมา" เดิมด้วย migration ที่ต้องรีวิว
- รักษา: UX ให้กรอกเงินตั้งต้นตอนสร้างร้าน

**FIN-3 · P1 · ลบรายรับที่มาจาก POS / ใบซื้อ / repayment ได้** (= ARC-1, spot-checked)
- หลักฐาน: `components/EntryList.tsx:200`; `DELETE /api/income/[id]` → `lib/queries.ts:287-293` plain DELETE; FK `ON DELETE SET NULL` (0038:39, 0051:21); stock purchase (0085:52)
- ผลกระทบ: บิลยัง paid, POS reports/journal/cash closing ยังนับ แต่รายรับร้านหาย
- แก้: 409 สำหรับแถวที่ผูกบิล/ใบซื้อ/repayment + ซ่อนปุ่ม

**FIN-4 · P1 · "เงินสด" ร้านไม่รวม capital** (spot-checked)
- หลักฐาน: `lib/shop-on-hand.ts:17-42` ไม่มี `capital_transactions`, `cash_movements` ขณะที่ capital journal Dr Cash (`shop-capital-posting-adapter.ts:41-50`)
- ผลกระทบ: ลงทุน 10,000 ใช้ 4,000 → แสดง −4,000; guard ถอนกำไร/จ่ายคืนบล็อกผิด
- แก้: ตัดสินนิยาม (รวม capital หรือเปลี่ยนป้ายเป็น "กระแสเงินสดสะสมจากการดำเนินงาน") แล้วเขียน test ตามนั้น

**FIN-5 · P1 · ลบสมาชิกร้านลบประวัติเงิน**
- หลักฐาน: `lib/shop-member-queries.ts:142-148` plain DELETE; `profit_withdrawals` และ `capital_transactions` CASCADE (0025:8, 0024:9)
- ผลกระทบ: on-hand เพิ่มขึ้นเท่ายอดที่สมาชิกเคยถอน, ประวัติหาย, journal ไม่ reverse
- แก้: บล็อกการลบเมื่อมี ledger rows หรือ soft-delete

**FIN-6 · P1 · รายจ่ายบูธเป็นเงินสดเสมอ** (กว้างกว่า AI-6)
- หลักฐาน: form manual ไม่ส่ง payment method (`BoothCombinedEntryForm.tsx:113-126`), schema ไม่มี (`booth-validation.ts:63-77`), `createBoothExpense` ไม่ insert (`booth-queries.ts:591-608`), receipt confirm (:62-77), update-kind (`update-kind/route.ts:113-128` ทิ้ง transfer)
- ผลกระทบ: สัดส่วน cash/transfer ของบูธผิด, guard จ่ายคืนตรวจผิดกระเป๋า (ยอดรวมไม่ผิด)
- แก้: เพิ่ม payment method end-to-end · **ข้อมูลเดิม:** ย้อนหลังไม่ทราบช่องทางจริง — คงเป็น cash พร้อมหมายเหตุ

**FIN-7 · P2 · บูธที่ปิดแล้วยังแก้ไขได้** — ลบ income/expense (`booth-queries.ts:526,623`), ลบสมาชิก (:742), repayment (`booth-creditor-repayment-queries.ts:66-80`), chat confirm/kind change · แก้: guard "booth must be open" → 409

**FIN-8 · P2 · สองนิยาม "วัน"** — business date (POS income :318, ใบซื้อ :240, cash closing) vs calendar `today()` (manual/AI `queries.ts:245,324`, ไปตลาด, Today screen, Rizq "วันนี้", POS journal date) · ตัวอย่าง: cutoff 03:00 ขายตอน 01:00 → ลงเมื่อวาน และไม่เห็นใน Today

**FIN-9 · P2 · POS client ตั้งวันที่ขายเองได้** — `pos-validation.ts:69-72` regex เท่านั้น, ใช้ตรง ๆ (`pos-close-bill-queries.ts:318`) · "2026-02-31" → 500

**FIN-10 · P2 · ป้ายทำให้เข้าใจผิด** — "ยอดขายเดือนนี้" รวม other income และเงินตั้งต้น (`RegularToday.tsx:77`); "กำไร" เป็น cash-basis; การ์ด split ใน Stats ติดป้ายตามช่วงที่เลือกแต่ใช้ all-time (`RegularStatsSummary.tsx:229-236`; `shop-split.ts:36`); repayment อยู่หมวด "อื่นๆ/variable"; delivery POS เป็น `storefront`

**FIN-11 · P2 · ค่าแรงบูธไม่สอดคล้อง** — combined และรายวันไม่รวมค่าแรง, summary รวม (`booth-queries.ts:836` vs :898)

**FIN-12 · P2 · Expected cash ใน cash closing เพี้ยน** — รวม cash expense ที่คนอื่นจ่าย (advance) และ payroll (cash เสมอ `hr-payroll-queries.ts:827`), ไม่รวม manual cash income (`daily-cash-queries.ts:154-158`)

**FIN-13 · P2 · เปลี่ยนชื่อสมาชิกบูธทำให้ยอดจ่ายคืนหาย** — advance ใช้ชื่อปัจจุบัน (`booth-queries.ts:766-775`), repayment เก็บชื่อเป็น text → rename แล้ว "repaid" = 0 จ่ายคืนซ้ำได้

**FIN-14 · P2 · investment_amount drift** — `updateShopMember` เขียนตรง (`shop-member-queries.ts:111`) ข้าม capital ledger

**FIN-17 · P3 · Journal ไม่ครบและไม่ sync** — post เฉพาะ POS/transfer/capital; ลบ transfer (`queries.ts:494`) หรือ income ไม่ reverse; inventory ติดลบ; capital เป็น cash เสมอ (`shop-validation.ts:55-61`) · **ห้ามสร้างรายงานบน journal จนกว่าจะแก้**

**FIN-18 · P3 · Float ใน report/input** — `lib/format.ts:3`, `pos-summary-queries.ts:138-158`, `pos-export-queries.ts:177,209`, menu cost; receipt confirm `parseFloat` ไม่จำกัดทศนิยม/ค่าสูงสุด; AI amount ไม่จำกัด → overflow 500; `toCents` truncate เกิน 2 ตำแหน่ง; การคำนวณสัดส่วน cents×cents เกิน safe integer ที่ ~1M บาทต่อฝั่ง

**FIN-19 · P3 · Today list แสดงช่องทางจ่ายผิด** — `listIncomeByDate`/`listExpenseByDate` ไม่ select `payment_method` (`queries.ts:258,378`) → แสดง "เงินสด" ทุกแถว

**FIN-21 · P3 · รายการวันที่อนาคตรั่วเข้า all-time** · **FIN-22 · P3 · booth repayment ไม่มี row lock** (ร้านมี `lockShopUser`)

### Suspected / Unverified

- **FIN-15 · P2 · Suspected** — "คืนทุนก่อน" หัก capital รวมจากกำไร (`booth-split.ts:279-293`); ถ้าค่าใช้จ่ายที่ใช้เงินทุนนั้นถูกบันทึกเป็น expense ด้วย = หักทุนซ้ำ (ลงทุน 10k ใช้ 10k ได้ 15k → ถอนได้ 0 แทน 5k) · ต้องยืนยันโมเดลที่ตั้งใจ
- **FIN-16 · P2 · Suspected** — ไม่มีกันบันทึกยอดขาย POS ซ้ำผ่าน AI/manual (prompt ไม่รู้จัก POS)
- **FIN-20 · P3 · Unverified** — `laborCostSummary` ใช้ `CURRENT_DATE` ของ DB (`hr-payroll-queries.ts:872`) และไม่ตั้ง session timezone (`lib/pg-config.ts`) — ถ้า DB เป็น UTC 7 ชั่วโมงแรกของเดือนจะใช้เดือนก่อน

### Findings ด้านการบันทึกที่กระทบตัวเลข (จาก Audit F)

AI-1 (confirm ซ้ำ → รายการซ้ำ), AI-2 (ไม่มี idempotency), AI-3 (สแกนทุกใบเป็นรายจ่าย), AI-8 (validation อ่อน), POS-1 (close-bill ไม่มี idempotency key) — ดูรายละเอียดใน `rizance-current-state-audit.md` §5.F/§5.G

## 7. Deterministic test cases (สำหรับ reconciliation suite ในอนาคต)

สมมติ: THB, cutoff 0, ไม่มีสมาชิก, ร้านว่าง เว้นแต่ระบุ · "วันนี้" = 2026-10-19 · **"ผลปัจจุบัน"** = สิ่งที่โค้ดตอนนี้จะให้ (ใช้เป็น characterization test ก่อนแก้)

| # | กรณี | Input | Expected (หลังแก้) | ผลปัจจุบัน |
|---|---|---|---|---|
| T1 | Worked example | ใบซื้อ 5,000 cash; POS ขาย 3,000 cash line cost 1,200 | income 3,000 · expense 5,000 · cash-basis profit −2,000 · on-hand −2,000 · CSV gross profit 1,800 · cash closing expected = opening − 2,000 | เหมือนกัน (ต้องคงไว้) |
| T2 | Repayment ร้าน | advance 500 (member, cash) → จ่ายคืน 500 cash | P&L expense = 500 · on-hand −500 | expense 1,000 |
| T3 | Advance บูธ | budget 1,000; advance 300 คนนอกจ่าย; คืน 300 | on-hand บูธ 700 | 400 |
| T4 | Opening cash | สร้างร้านพร้อมเงินตั้งต้น 10,000 | income เดือน 0 · on-hand 10,000 (ตามนิยามที่ตัดสิน) | income 10,000 |
| T5 | Split payment | บิล 300 cash + 200 PromptPay | income cash 300 / transfer 200 · journal Dr 1000 300 / Dr 1010 200 / Cr 4000 500 · void แล้วทุก metric = 0 | ผ่าน (ต้องคงไว้) |
| T6 | Transfer | cash → bank 1,000 | P&L ไม่เปลี่ยน · cash −1,000 · bank +1,000 · ลบแล้ว journal reverse | journal ไม่ reverse |
| T7 | Capital | ลงทุน 10,000 cash | P&L ไม่เปลี่ยน · on-hand ตามนิยาม · investment 10,000 = Σ ledger | on-hand ไม่รวม |
| T8 | ลบสมาชิก | สมาชิกเคยถอน 2,000 | บล็อกการลบ หรือ on-hand ไม่เปลี่ยน | on-hand +2,000 |
| T9 | ลบ income ของ POS | DELETE income ที่ผูกบิล | 409 | ลบได้ |
| T10 | Cutoff | cutoff 3; ปิดบิล 2026-10-20 01:30 BKK | sale date 2026-10-19 · Today ตอน 01:30 เห็น · manual entry ตอน 01:30 ลงวันเดียวกัน | manual ลง 10-20 |
| T11 | บูธปิดแล้ว | ปิดบูธ แล้วลบ income / ลบสมาชิก / จ่ายคืน | 409 ทุกกรณี | สำเร็จ |
| T12 | ค่าแรงบูธ | พนักงาน 500/วัน งาน 3 วัน | booth profit และ combined รวม −1,500 ทั้งคู่ | combined ไม่รวม |
| T13 | Precision | 0.10 + 0.20; 33.33 × 3; 9,999,999,999.99; เกินกว่านั้น | "0.30" · "99.99" · รับ · 400 (ไม่ใช่ 500) รวมเส้นทาง AI/receipt | overflow 500 |
| T14 | Period boundary | anchor 2026-10-19 last_7; เดือนตุลาคม | 10-13 รวม, 10-12 ไม่รวม · [10-01, 11-01) | ผ่าน (`test-period-ranges`) |
| T15 | Withdrawable | capital A 6,000 / B 4,000; profit 15,000; A ถอน 3,000 cash | splittable 5,000 → A 3,000, B 2,000 · A เหลือ 0 · on-hand −3,000 | ต้องยืนยัน FIN-15 |
| T16 | Advance + cash closing | advance 400 cash | on-hand ร้านไม่กระทบ · expected cash ไม่กระทบ | expected cash −400 |
| T17 | Rename สมาชิกบูธ | "A" advance 500 คืน 500 → rename "B" | ยอดค้าง 0 | ค้าง 500 |
| T18 | ป้าย split ใน Stats | แท็บ 7 วัน | ป้าย "ทั้งหมด" หรือข้อมูล 7 วันจริง | ป้ายผิด |
| T19 | Confirm receipt ซ้ำ | ส่ง confirm 2 ครั้งพร้อมกัน | expense 1 ชุด · ครั้งที่สอง 409 | 2 ชุด |
| T20 | AI สลิปรายรับ | สแกนสลิปรับโอน | บันทึกเป็น income หรือให้ผู้ใช้เลือกก่อนบันทึก | บันทึกเป็น expense |
| T21 | Close bill retry | ส่ง close-bill ซ้ำด้วย key เดียวกัน | บิลเดียว · income เดียว · ตัดสต็อกครั้งเดียว | ซ้ำ (POS-1 Suspected) |

**Coverage ปัจจุบัน:** tests การเงินมีเพียง `scripts/test-*` (posting adapters, booth split, period ranges, break-even, categories) — **ไม่มี test ครอบคลุม on-hand, creditor repayment, opening balance หรือ reconcile POS income กับ shop income**

## 8. การตัดสินใจที่ต้องมีก่อนแก้ (ไม่เปลี่ยนนิยามในรอบนี้)

| เรื่อง | ตัวเลือก | ผลต่อข้อมูลเดิม |
|---|---|---|
| ป้าย "กำไร" (cash-basis) | (a) เปลี่ยนป้ายเป็น "รายรับ − รายจ่าย" / "เงินเข้า−ออกสุทธิ" (b) เพิ่มมุมมองกำไรขั้นต้นจาก POS line cost ควบคู่ | ไม่มี |
| On-hand (FIN-4) | (a) รวม capital + opening balance (b) คงสูตร เปลี่ยนป้าย | (a) ต้องมีที่เก็บ opening balance |
| เงินตั้งต้น (FIN-2) | (a) capital ของเจ้าของ (b) opening balance แยก | แถว "ยอดยกมา" เดิมต้องย้าย — migration ต้องรีวิว |
| Repayment (FIN-1) | (a) tag แล้วตัดออกจาก P&L (b) เลิก insert expense | แถวเดิม: tag ย้อนหลังหรือคงไว้ + หมายเหตุ |
| Withdrawable (FIN-15) | ยืนยันโมเดล "คืนทุนก่อน" | — |
| Inventory/COGS | อยู่นอก scope (ไม่ทำ ERP) — แสดงกำไรขั้นต้นจาก POS ได้โดยไม่ต้องทำบัญชีสินค้าคงเหลือเต็มรูป | — |
