# ระบบเช่าจริง โปรโมชั่น และประวัติการเช่า (Rental & history)

สถานะ: ใช้งานได้จริงแบบ prepaid จากยอดเงินสมาชิก; รองรับส่วนลดรายชั่วโมงและแพ็กเกจเหมา
อัปเดต: 2026-12-19

## ภาพรวม

- ลูกค้าเลือกเครื่องที่หน้า `/rent` แล้วชำระเงินล่วงหน้า ระบบหักจาก `user.balanceSatang` ก่อนสร้าง lease ผ่าน Controller
- มีโปรโมชั่น 2 แบบที่ตั้งค่าได้จากหน้าแอดมิน:
  1. **ส่วนลดรายชั่วโมง** — ลดเป็นเปอร์เซ็นต์ตามวันและช่วงเวลา ใช้ได้กับทุกเครื่องหรือเครื่องที่เลือก
  2. **แพ็กเกจเหมา** — ราคาคงที่สำหรับจำนวนชั่วโมงที่กำหนด ซื้อได้ในวัน/เวลาที่กำหนด และเลือกนโยบายคืนเงินได้
- ลูกค้าเห็นราคารายชั่วโมง/ส่วนลด/แพ็กเกจจาก quote ของเซิร์ฟเวอร์ก่อนยืนยัน และระบบตรวจ fingerprint อีกครั้งตอนหักเงิน
- Controller ยังเป็นเจ้าของสถานะ/เวลา/การจับคู่ของ lease ทั้งหมด; ฝั่งเว็บเป็นเจ้าของราคา ส่วนลด เงิน และประวัติ
- เมื่อสิ้นสุดก่อนกำหนด ระบบคืนเงินตามเวลาที่ไม่ได้ใช้ตามเงื่อนไขของราคาที่ซื้อ; รายการเก่าที่ไม่มี ledger รายชั่วโมงยังใช้สูตรเดิม
- ประวัติการเช่าอยู่ที่ `/history` (ลูกค้า) และ `/admin/rentals` (แอดมิน)
- การเติมเงินทำได้ที่ `/topup` (TrueMoney, PromptPay QR/โอนธนาคาร, คูปอง UI) และแอดมินปรับยอดที่ `/admin/users`; ดู [topup.md](topup.md)

## โปรโมชั่น

### หน้าแอดมินและ API

- หน้า `/admin/settings/promotions` (เมนู "ตั้งค่าโปรโมชั่น") แสดงสองส่วน: **ส่วนลดรายชั่วโมง** และ **ราคาเหมา / แพ็กเกจเหมา**
- สร้าง/แก้ไข/ลบ/เปิด-ปิดผ่าน:
  - `GET /api/admin/promotions`
  - `GET|POST /api/admin/promotions/discounts`, `PUT|DELETE /api/admin/promotions/discounts/{id}`, `PATCH /api/admin/promotions/discounts/{id}/enabled`
  - `GET|POST /api/admin/promotions/packages`, `PUT|DELETE /api/admin/promotions/packages/{id}`, `PATCH /api/admin/promotions/packages/{id}/enabled`
- ทุกเส้นทางแอดมินใช้ session role `admin` และตรวจ same-origin สำหรับคำขอเขียน
- เลือกเครื่องได้สองแบบ: **ทุกเครื่อง** (รวมเครื่องใหม่ในอนาคต) หรือ **เลือกเครื่อง** (ตรวจว่าเครื่องมีอยู่จริงในรายการปัจจุบัน)
- ไม่มีระบบสาขาในฐานข้อมูลหรือ API

### ส่วนลดรายชั่วโมง

- หนึ่งรายการมี ชื่อ, วันที่ใช้ได้ (บิตวันจันทร์–อาทิตย์), เวลาเริ่ม/สิ้นสุดในวันเดียว, เปอร์เซ็นต์จำนวนเต็ม 1–99%, ขอบเขตเครื่อง, สถานะเปิดใช้งาน
- ใช้เวลา `Asia/Bangkok` (UTC+07:00 คงที่) ระดับนาที; รองรับ `00:00–24:00`; ไม่รองรับช่วงข้ามเที่ยงคืนในรายการเดียว (สร้างสองรายการ)
- เป็นตารางซ้ำรายสัปดาห์จนกว่าจะปิด ไม่มีวันเริ่ม/สิ้นสุดแบบครั้งเดียว
- หลายรายการทับกันได้ **ไม่สะสมส่วนลด**: ณ ขณะใดใช้เปอร์เซ็นต์สูงสุดที่ตรงกับเครื่องนั้น; เปอร์เซ็นต์เท่ากันให้รายการที่แก้ไขล่าสุดก่อน แล้วจึงเทียบ id
- แก้ไข/เปิด-ปิดมีผลกับ quote และการซื้อใหม่ทันที; รายการที่ซื้อไปแล้วเก็บ snapshot ไว้ไม่เปลี่ยน
- ทุกการแก้ไขเพิ่ม `revision`

### แพ็กเกจเหมา

- หนึ่งรายการมี ชื่อ, จำนวนชั่วโมงเต็ม 1–24, ราคาเหมาเป็นจำนวนเต็มบาท ≥ 1, นโยบายคืนเงิน, วันและเวลา **ที่ลูกค้าซื้อได้**, ขอบเขตเครื่อง, ลำดับการแสดงผล, สถานะเปิดใช้งาน
- วันและเวลามีผลตอนซื้อ: ลูกค้าต้องกดซื้อภายในวัน/เวลาที่กำหนด (เวลาไทย) เมื่อซื้อแล้วได้เวลาตามแพ็กเกจเต็มจำนวนและใช้เมื่อไรก็ได้ภายในรอบเช่า
- เปิดหลายแพ็กเกจพร้อมกันได้ ลูกค้าเห็นเป็นตัวเลือกเรียงตาม `displayOrder`; ค่าเริ่มต้นคือ **ราคาปกติรายชั่วโมง** และลูกค้าต้องเลือกแพ็กเกจเอง
- ราคาแพ็กเกจเป็นราคาคงที่ ไม่นำส่วนลดรายชั่วโมงมาซ้อน และไม่นำส่วนลดไปใช้กับค่าต่อเวลา
- นโยบายคืนเงิน:
  - `prorated` — **คืนตามเวลาที่เหลือ**: ถ้าเลิกหลังเริ่มแล้ว คืนตามสัดส่วนวินาทีของราคาแพ็กเกจเต็มจำนวน (ไม่ใช่อัตรารายชั่วโมงปกติ)
  - `none` — **ไม่คืนเมื่อเริ่มใช้**: หลังเริ่มใช้งานแล้วไม่คืนค่าแพ็กเกจ แต่ยังคืนค่าต่อเวลาที่ไม่ได้ใช้ตามปกติ
- ทุกนโยบายคืนเต็มจำนวนรวมค่าต่อเวลาถ้าไม่เคยเริ่มใช้งาน หรือ Controller ปฏิเสธ/ยกเลิกก่อนเริ่ม
- ปล่อยให้หมดเวลาตามปกติถือว่าใช้เวลาครบ ไม่มีการคืนเงิน แม้ลูกค้าจะไม่ได้เชื่อมต่อ

### การคิดราคาและ Quote

- `POST /api/rentals/quote` (ต้อง login) รับ `{ machineId, pricing }` โดย `pricing` เป็นอย่างใดอย่างหนึ่ง:
  - `{ kind: "regular", hours }` — 1–24 ชั่วโมงเต็ม
  - `{ kind: "package", packageId, packageRevision }`
- Endpoint ตรวจเครื่องกับ Controller ว่าอนุมัติ เปิดให้เช่า และราคาปกติเป็นจำนวนเต็มบาท แล้วคำนวณจากข้อมูลจริงในฐานข้อมูล
- **จุดเริ่มคิดส่วนลดรายชั่วโมงคือเวลาที่ลูกค้าชำระเงิน** ตามนาฬิกาเซิร์ฟเวอร์ ไม่ใช่เวลาที่ Agent บูตเสร็จ
- เวลาเช่าถูกแบ่งเป็น slot ละ 1 ชม. ตั้งแต่เวลาเริ่ม; ภายใน slot แบ่งตามขอบเขตโปรโมชั่นและเที่ยงคืน ใช้ส่วนลดสูงสุดกับแต่ละช่วงย่อย แล้วคิดส่วนลดตามสัดส่วนวินาทีและปัดครึ่งขึ้นเป็นสตางค์ **ต่อ slot**
- ตัวอย่าง: ปกติ ฿11/ชม. เริ่ม 14:00 เช่า 3 ชม. มีโปร 40% ถึง 15:00 → ชม. แรกจ่าย ฿6.60, ชม. ที่ 2–3 จ่าย ชม. ละ ฿11 รวม ฿28.60
- ราคาปกติ/ราคาแพ็กเกจเป็นจำนวนเต็มบาท แต่ยอดหลังส่วนลดรายชั่วโมงอาจมีเศษสตางค์; คำนวณด้วย BigInt/rational และไม่ใช้ทศนิยมลอยตัวกับเงิน
- Quote คืน `pricing`, `originalTotalSatang`, `discountSatang`, `totalSatang`, `serverTimeUtc` และ `pricingFingerprint` (SHA-256 จากยอดเงินและชุดโปรโมชั่น/revision/เปอร์เซ็นต์ที่ใช้; ไม่รวมเวลาที่เลื่อนไปไม่กี่วินาที)
- `POST /api/rentals` รับ `{ machineId, requestId, pricing, pricingFingerprint }` สำหรับรายการใหม่ (ไม่รับรูปแบบ `hours` เดิมอีก)
- ภายใน immediate transaction: ตรวจ `requestId` เดิมก่อน → คำนวณ quote ใหม่ ณ ตอนหักเงิน → เทียบ fingerprint → บันทึก payment/slot → หักเงิน → จึงเรียก Controller ด้วย `durationSeconds` ของแผนที่เลือก
- ถ้าราคา โปรโมชั่น revision หรือสิทธิ์แพ็กเกจเปลี่ยนจน fingerprint ไม่ตรง หรือแพ็กเกจหมดช่วง/ถูกปิด → `409` (`quote-changed`, `package-changed`, `package-unavailable`) โดยไม่หักเงินและไม่เรียก Controller
- Retry ด้วย `requestId` เดิมต้องได้รายการเดิมแม้เงื่อนไขจะเปลี่ยนภายหลัง (รวมถึงหลังช่วงแพ็กเกจปิด); fingerprint ของคำขอที่บันทึกมี pricing fingerprint เดิม
- หลังหักเงินแล้วใช้ flow confirm/reject/reconcile เดิม; ถ้า Controller ปฏิเสธหรือติดต่อไม่ได้ รายการ pending ใช้ snapshot เดิมและคืนเต็มจำนวนเมื่อถูกปฏิเสธ
- `GET /api/rentals/promotions` เป็น public/no-store คืนเฉพาะโปรโมชั่นที่ใช้ได้ ณ เวลาปัจจุบันพร้อม `serverTimeUtc` และ `refreshAtUtc` สำหรับดึงใหม่เมื่อถึงขอบเขตตารางถัดไป

### การต่อเวลา

- `POST /api/my-leases/{id}/extend` ยังคิดราคาปกติรายชั่วโมง (`hourlyPriceSatang × hours`) เท่านั้น
- ไม่ใช้ส่วนลดรายชั่วโมง ไม่ต่ออายุแพ็กเกจ และไม่เรียก pricing engine ของโปรโมชั่น
- หน้าต่อเวลาแสดงข้อความนี้ชัดเจน

## กติกาเงินและเวลา

| กติกา | ค่า |
| --- | --- |
| ราคาปกติต่อชั่วโมง | จำนวนเต็มบาทเท่านั้น เก็บใน Controller เป็นสตางค์ `hourly_price = บาท × 100`; ราคาที่ไม่ใช่จำนวนเต็มบาทจะไม่แสดงเป็นเครื่องพร้อมเช่า |
| จำนวนชั่วโมงปกติ | จำนวนเต็ม 1–24 ชั่วโมงต่อการสร้างรายการ และ 1–24 ชั่วโมงต่อการต่อเวลา |
| จำนวนชั่วโมงแพ็กเกจ | จำนวนเต็ม 1–24 ชั่วโมง; ราคาแพ็กเกจจำนวนเต็มบาท ≥ 1 |
| ยอดชำระเริ่มต้น | `totalSatang` จาก quote: ราคาปกติ × ชั่วโมง − ส่วนลดรายชั่วโมง หรือราคาแพ็กเกจ |
| ยอดต่อเวลา | `hourlyPriceSatang × ชั่วโมงที่ต่อ` (ใช้ราคาปกติ snapshot ของรายการนั้น) |
| เงินคืน | คิดตามสัดส่วนวินาทีของยอดที่จ่ายจริงแต่ละก้อน (slot รายชั่วโมง/แพ็กเกจ/ต่อเวลา) ปัดครึ่งขึ้นเป็นสตางค์ |

### กติกาคืนเงินแบบละเอียด

1. **ไม่เคยเริ่ม** (`startsAtUtc` ว่าง หรือ `endedAtUtc <= startsAtUtc`): คืนเต็มจำนวนที่ชำระทั้งหมด รวมค่าต่อเวลาและไม่คิดนโยบาย `none` ของแพ็กเกจ
2. **เริ่มแล้ว**: ตัดเวลาที่ใช้จริงจากก้อนพื้นฐานก่อน (slot รายชั่วโมงของราคาปกติ หรือก้อนเวลาแพ็กเกจ) แล้วจึงจากรายการต่อเวลาตามลำดับ
3. **ราคาปกติทั่วไป**: แต่ละ slot คืนตาม `charged_satang ของ slot × เวลาที่เหลือ / 1 ชม.` ปัดครึ่งขึ้นเป็นสตางค์; ไม่ได้เฉลี่ยรวมทุกชั่วโมง
4. **แพ็กเกจ `prorated`**: ก้อนแพ็กเกจคืน `amount_satang × เวลาที่เหลือ / ชั่วโมงแพ็กเกจ` ปัดครึ่งขึ้น
5. **แพ็กเกจ `none`**: ก้อนแพ็กเกจคืน 0 หลังเริ่ม แต่รายการต่อเวลายังคืนตามเวลาที่เหลือ; ระบบบันทึกหมายเหตุและ `settled_at` แม้ยอดคืนเป็น 0
6. **เพดาน**: คืนไม่เกินยอดที่ชำระและไม่เกินยอดที่ยังไม่เคยคืน; เรียกซ้ำไม่คืนซ้ำ (CAS ด้วย `settled_at IS NULL`)
7. **รายการเก่าที่ไม่มี slot ledger**: ใช้สูตรรวมยอดเดิม — `paidSatang` คูณสัดส่วนเวลารวมที่ไม่ได้ใช้ของ `paidSeconds` แล้วปัดครึ่งขึ้นเป็นสตางค์
8. หมดเวลาตามกำหนด → คืน 0; แอดมินเพิ่มเวลา (ฟรี) → ยังใช้กติกาของยอดที่ชำระ; แอดมินลดเวลา/ยกเลิก/ปิดเครื่อง/reboot/Agent ล้มเหลวหลังเริ่ม → ใช้กติกาข้างต้น

`paidSeconds = durationSeconds + Σ extension.additionalSeconds (สถานะ charged)` และ `paidSatang = amountSatang + extensionSatang` ตามที่บันทึกใน payment row

## ที่เก็บข้อมูล

### Auth DB (migrate แบบ lazy/additive ใน `src/lib/rental-schema.ts`)

ตารางการเงินเดิม:

- `rental_payments` — หนึ่งแถวต่อรายการเช่า: `id` (idempotency key ของ Controller), user, machine snapshot, ราคาปกติ/ชั่วโมง, duration, extension, refunded, สถานะpending/confirmed/rejected, timestamps
- คอลัมน์เพิ่ม: `pricing_mode` (`regular`/`package`, default `regular`), `discount_satang` (default 0), `package_id`, `package_name`, `package_revision`, `package_refund_policy` (`prorated`/`none`)
- `amount_satang` คือยอดสุทธิที่หักจริง; ราคาก่อนลดของ regular = `amount_satang + discount_satang`; ราคาเต็มของแพ็กเกจ = `amount_satang`; `hourly_price_satang` เก็บราคาปกติไว้คิดต่อเวลา
- `rental_payment_slots` — ledger ราคาพื้นฐานของ regular ต่อ slot 1 ชม.: `starts_at_ms`, `ends_at_ms`, `regular_satang`, `discount_satang`, `charged_satang`, `applied_discounts` (snapshot JSON ของโปรที่ใช้; เขียนโดยเซิร์ฟเวอร์)
- `rental_extension_payments` — การต่อเวลาแต่ละครั้ง `(paymentId, requestKey)` พร้อม `status` (`charged`/`released`)
- `rental_payment_requests` — idempotency ของการสร้างรายการ `(userId, requestKey) → paymentId + fingerprint`

ตารางโปรโมชั่น:

- `rental_discounts` — `name`, `days_mask`, `start_minute`, `end_minute`, `discount_percent`, `all_machines`, `enabled`, `revision`, audit timestamps/by
- `rental_discount_machines(discount_id, machine_id)` สำหรับโหมดเลือกเครื่อง
- `rental_packages` — `name`, `hours`, `price_satang`, `refund_policy`, `days_mask`, `start_minute`, `end_minute`, `all_machines`, `display_order`, `enabled`, `revision`, audit timestamps/by
- `rental_package_machines(package_id, machine_id)`

ข้อสำคัญ:

- ตารางการเงินไม่ผูก FK ไปยังตารางโปรโมชั่น เพื่อให้ลบ/แก้โปรโมชั่นได้โดยประวัติเดิมไม่เสีย
- การเพิ่มคอลัมน์ในฐานข้อมูลเดิมทำด้วย `ALTER TABLE` แบบตรวจคอลัมน์ซ้ำ; ข้อมูลเดิมได้ `pricing_mode='regular'`, `discount_satang=0` และใช้ fallback refund เดิม
- ไม่มีการแก้ schema ของ better-auth; Controller ยังมี schema ของตัวเองและไม่รู้จักโปรโมชั่น

### Controller

- ยังรับเพียง `durationSeconds` และ `idempotencyKey`; ไม่มีฟิลด์ราคา/ส่วนลด/แพ็กเกจ
- `LeaseDto` เก็บ `ended_at`/`paymentId` (schema 28 และ migration 025/028 เดิม) เพื่อให้เว็บ join payment และ settle เงินได้

## Flow

### สร้างรายการ (`POST /api/rentals`)

1. ตรวจ session/origin; ตรวจ body ว่าเป็น `machineId`, `requestId`, `pricing`, `pricingFingerprint` เท่านั้น
2. อ่าน `/internal/machines` ตรวจว่าเครื่อง approved + `canRent` + ราคาปกติเต็มบาท
3. เปิด immediate transaction ใน auth DB:
   - ตรวจ idempotency `requestId` ก่อน (คืนรายการเดิมถ้าตรง fingerprint)
   - คำนวณ quote จากโปรโมชั่นปัจจุบัน; regular ใช้ส่วนลดรายชั่วโมง, package ตรวจ enabled/schedule/machine/revision
   - เทียบ fingerprint กับที่ลูกค้าเห็น; ไม่ตรง → 409
   - หักเงิน + insert payment และ slot ledger (regular)
4. เรียก Controller `POST /internal/leases` ด้วย `idempotencyKey = payment.id` และ `durationSeconds = ชั่วโมงที่ซื้อ × 3600`
5. ผลลัพธ์: สำเร็จ → `confirmed`; 4xx → reject + คืนเต็ม; 503/timeout → retry 2 ครั้งแล้วคง `pending` (ตอบ 503)
6. ยอดไม่พอ → HTTP 402 `insufficient-funds` โดยไม่สร้าง lease

### ต่อเวลา (`POST /api/my-leases/{id}/extend`)

1. บังคับ `additionalSeconds` เป็นพหุคูณของ 3600 และ 1–24 ชม.
2. อ่าน lease จาก Controller; resolve `paymentId`; ตรวจ owner ก่อนหักเงิน
3. หักเงิน + บันทึก extension (`charged`) ใน payment ที่ resolve ได้ (ใช้ราคาปกติ snapshot)
4. เรียก Controller extend; 4xx → ปล่อย extension คืนเงินทันที; 503 → คงเงินที่หักไว้ (retry key เดิมไม่หักซ้ำ) และส่วนที่ไม่ได้ใช้จะถูกคืนตอนสิ้นสุด
5. ถ้า Agent ไม่ ACK คำสั่ง `ApplyLease` จน command หมดอายุ Controller ปลด optimistic lock และ revive outbox แถวเดิมเมื่อต่อเวลาครั้งถัดไป

### คืนเงินอัตโนมัติ

`GET /api/my-leases`, `GET /api/rentals` และ `GET /api/admin/rentals` เรียก `settleRentalRefunds` ก่อนแสดงผล: หา payment ที่ `confirmed` และ `settled_at IS NULL` ที่ lease สิ้นสุดแล้ว → คำนวณ/คืนเงิน + mark settled (CAS กันคืนซ้ำ) แล้วจึงประกอบประวัติ

การจับคู่ lease กับ payment ใช้ `lease.paymentId` (idempotency key ของ create) เป็นหลัก และ fallback เป็น `lease.id` เฉพาะรายการเก่า; ถ้า lease จบแล้วแต่ยังไม่มี `endedAtUtc` ระบบยังไม่ mark settled เพื่อรอ end time จริง

`GET /api/my-leases` คืน `{ leases, balanceSatang }` โดยอ่านยอดหลัง settle — `/my-machines` จึงแสดงยอดเงินคืนจาก poll (3 วิ) ได้ทันที

### ยกเลิกการเช่า (`POST /api/my-leases/{id}/cancel`)

เจ้าของยกเลิก lease ที่ `preparing`/`active` ได้: resolve paymentId → Controller cancel → settle refund ทันที → คืน `lease`, `refundedSatang`, `paymentRefundedSatang`, `balanceSatang`; UI อัปเดตยอดและแสดงข้อความคืนตามเงื่อนไข

### ประวัติการเช่า

- `GET /api/rentals` (เจ้าของ): `{ balanceSatang, controllerAvailable, summary, entries }` — Controller ล่มจะ fallback แสดง payment โดย `state: "unknown"`
- `GET /api/admin/rentals` (แอดมิน): join lease ล่าสุด 500 รายการ + payment + สมาชิก; `summary` มีรายได้สุทธิ/คืนเงินทั้งหมดจาก payment
- Entry มีข้อมูล `pricingMode`, `discountSatang`, `packageName`, `packageRefundPolicy` เพิ่มจากยอดเงินเดิม
- `/my-machines` แสดงเฉพาะ lease `state=active`; รายการ `pending`/`preparing` แสดงเป็นสถานะกำลังเตรียม/รอเปิดเครื่อง

## หน้าเว็บ

| หน้า | สิ่งที่แสดง |
| --- | --- |
| `/rent` | แบนเนอร์โปรโมชั่นที่ใช้ได้ตอนนี้, ป้ายลด/แพ็กเกจบนการ์ดเครื่อง, Dialog เลือกแผนราคาปกติหรือแพ็กเกจ, จำนวนชั่วโมง (regular), quote ราย slot และยอดสุทธิ, ยอดเงินคงเหลือ, ปุ่มยืนยัน |
| `/my-machines` | lease ที่กำลังเช่า; การ์ดแสดงแพ็กเกจ/ส่วนลดที่จ่ายจริง, ต่อเวลา (ราคาปกติ), ยกเลิกพร้อมยอดคืน, Moonlight/Parsec |
| `/history` | 2 Tabs: ประวัติเติมเงิน และประวัติการเช่า (ยอดก่อนลด/ส่วนลด/ยอดชำระ/คืน/สุทธิ, ป้ายแพ็กเกจ/ส่วนลด, รายละเอียด) |
| `/admin/settings/promotions` | จัดการส่วนลดรายชั่วโมงและแพ็กเกจ: เทมเพลตสำเร็จรูป, preview, ฟอร์มสองคอลัมน์, สวิตช์เปิด-ปิด, ลบ |
| `/admin/rentals` | Dashboard ประวัติการเช่า: stats, charts, ตาราง/pagination, ป้ายแพ็กเกจ/ส่วนลด และรายละเอียดนโยบายคืนเงิน |

รายละเอียด Dialog ฝั่งลูกค้า:

- เมื่อมีแพ็กเกจที่ซื้อได้กับเครื่องนั้น จะแสดงตัวเลือกแผนเป็น radio card: ราคาปกติรายชั่วโมง (พร้อมป้ายลดสูงสุดถ้ามี) และแพ็กเกจแต่ละรายการ
- แผนราคาปกติ: กำหนด 1–24 ชม.; quote แสดง slot ที่ได้ลด พร้อมชื่อโปรและเปอร์เซ็นต์; ถ้าไม่มีส่วนลดแสดงยอดแบบกระชับ
- แผนแพ็กเกจ: ล็อกชั่วโมงตามแพ็กเกจ แสดงราคา นโยบายคืนเงิน และข้อความว่าไม่ซ้อนกับส่วนลดรายชั่วโมง
- ก่อนกดยืนยันจะใช้ `pricingFingerprint` จาก quote ปัจจุบัน; ถ้าเงื่อนไขเปลี่ยนจะแจ้ง 409 ให้ตรวจราคาใหม่ ไม่หักเงินอัตโนมัติ
- ถ้า Controller/เครือข่ายตอบ Unknown (503) หน้าจะล็อกตัวเลือกและปุ่มเปลี่ยนเป็น "ตรวจสอบรายการเดิมอีกครั้ง" โดยใช้ `requestId` เดิม เพื่อกันหักซ้ำ

## Realtime machine list (`/rent`)

- `GET /api/machines/stream` เป็น Server-Sent Events แบบ public: hub เดียวใน process poll Controller ทุก 2 วิ, hash รายการ public เป็น `version`, ส่ง `machines` event เมื่อเปลี่ยน, `status` live/offline และ heartbeat 15 วิ; หยุด poll เมื่อไม่มีผู้ฟัง 30 วิ และ backoff 1→2→4→8→15 วิเมื่อ Controller ล่ม
- Client (`useRentalMachines`) hydrate ด้วย `GET /api/machines` แล้วเปิด EventSource; fallback polling ทุก 3 วิเฉพาะตอนแท็บ visible, คงรายการเดิมเมื่อ error และ reconnect เมื่อ focus/online/visible
- `useRentalPromotions` ดึง `/api/rentals/promotions` ตอนเปิดหน้า/เปิด dialog, ขอใหม่เมื่อถึง `refreshAtUtc`, ทุก 30 วิ และเมื่อ focus/online/visible

## ข้อจำกัดและ edge cases

- ระบบเติมเงินออนไลน์อยู่ใน [topup.md](topup.md); ยังไม่มีใบเสร็จ/ภาษี
- ส่วนลดและแพ็กเกจมีผลกับ **การซื้อรายการใหม่** เท่านั้น; การต่อเวลาเป็นราคาปกติเสมอ
- ส่วนลดรายชั่วโมงคิดตามเวลาที่ชำระเงิน ไม่ใช่เวลาที่ Agent บูตเสร็จ; หลังจากซื้อแล้วเวลาอาจคลาดจากช่วงเวลาใช้งานจริงเล็กน้อยตามระยะบูต
- ไม่มีระบบสาขา, โปรโมชั่นรายวันที่ระบุวันที่จริง/วันหยุด, ช่วงข้ามเที่ยงคืนในรายการเดียว, การสะสมส่วนลด, คูปอง และส่วนลดค่าต่อเวลา
- ไม่มี background job settle; เงินจะถูกคืนตอนมีการเรียกหน้า `/my-machines`, `/history` หรือ `/admin/rentals` ครั้งถัดไป
- เงินคืนคิดตามเวลาจริงเป็นวินาทีและต่อก้อน จึงอาจมีเศษสตางค์; การชำระเริ่มต้นอาจมีเศษสตางค์เมื่อใช้ส่วนลดรายชั่วโมง
- รายการเช่าที่สร้างก่อนมีระบบชำระเงิน (legacy) แสดงในประวัติโดยไม่มีตัวเลขเงินและต่อเวลาไม่ได้
- Controller ยังเป็น subsystem แยก; การติดตั้ง/อัปเดต Agent และ hardware acceptance อยู่ใน [full-rental-roadmap.md](full-rental-roadmap.md) และ [agent-acceptance.md](agent-acceptance.md)

## คำสั่งตรวจสอบ

```powershell
# Controller (ไม่มีการแก้ในงานโปรโมชั่นนี้)
dotnet test services\Controller.Tests

# Next: ledger + promotion domain/routes + UI
pnpm test:rentals
pnpm exec vitest run --configLoader runner tests/rental-browser.test.tsx tests/rental-machine-card.test.tsx

# typecheck / lint / build
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

ในฐานข้อมูล:

```powershell
# Controller
& 'C:\Users\User\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' -c "import sqlite3;c=sqlite3.connect(r'file:C:\Users\User\Documents\kamenraiderplay\data\controller.sqlite?mode=ro',uri=True);print(c.execute('pragma user_version').fetchone()[0]);print([r[1] for r in c.execute('pragma table_info(leases)')])"

# Auth DB: โปรโมชั่น/การชำระ/ยอดเงิน
& 'C:\Users\User\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' -c "import sqlite3;c=sqlite3.connect(r'file:C:\Users\User\Documents\kamenraiderplay\data\auth.sqlite?mode=ro',uri=True);print(c.execute('select name, enabled, revision from rental_discounts').fetchall());print(c.execute('select name, hours, price_satang, refund_policy, enabled from rental_packages').fetchall());print(c.execute('select pricing_mode, amount_satang, discount_satang, refunded_satang from rental_payments order by rowid desc limit 10').fetchall())"
```
