# ระบบเช่าจริงและประวัติการเช่า (Rental & history)

สถานะ: ใช้งานได้จริงแบบ prepaid จากยอดเงินสมาชิก; ระบบเติมเงินออนไลน์เพิ่มใน [topup.md](topup.md)
อัปเดต: 2026-11-20

## ภาพรวม

- ลูกค้าเลือกเครื่องที่หน้า `/rent` กำหนดจำนวนชั่วโมง แล้วกด **ยืนยันการเช่า** ระบบจะหักค่าเช่าจาก `user.balanceSatang` ก่อนสร้าง lease ผ่าน Controller
- Controller ยังเป็นเจ้าของสถานะ/เวลา/การจับคู่ของ lease ทั้งหมด; ฝั่งเว็บเป็นเจ้าของยอดเงินและบันทึกการชำระเงิน (ดู [full-rental-roadmap.md](full-rental-roadmap.md))
- เมื่อสิ้นสุดการเช่า (หมดเวลา, แอดมินปิดเครื่อง/ยกเลิก/ลดเวลา, reboot หรือ Agent ล้มเหลว) ระบบคืนเงินตามเวลาที่ไม่ได้ใช้ให้อัตโนมัติแบบ prorate
- มีประวัติการเช่าทั้งฝั่งลูกค้า `/history` และแอดมิน `/admin/rentals`
- การเติมเงินทำได้ที่ `/topup` (TrueMoney, PromptPay QR/โอนธนาคาร, คูปอง UI) และยังมีแอดมินปรับยอดที่ `/admin/users` ได้; ดู [topup.md](topup.md)

## กติกาเงินและเวลา

| กติกา | ค่า |
| --- | --- |
| ราคาต่อชั่วโมง | จำนวนเต็มบาทเท่านั้น (เช่น ฿10, ฿20, ฿40) เก็บใน Controller เป็นสตางค์ `hourly_price = บาท × 100`; ราคาที่ไม่ใช่จำนวนเต็มบาทจะถูกปฏิเสธและไม่แสดงเป็นเครื่องพร้อมเช่า |
| จำนวนชั่วโมง | จำนวนเต็ม 1–24 ชั่วโมงต่อการสร้างรายการ และ 1–24 ชั่วโมงต่อการต่อเวลา (ไม่รับนาที/วินาทีจากผู้ใช้) |
| ยอดชำระเริ่มต้น | `hourlyPriceSatang × ชั่วโมง` (เป็นบาทเต็ม) หักทันทีตอนสร้างรายการ |
| ยอดต่อเวลา | `hourlyPriceSatang × ชั่วโมงที่ต่อ` (ใช้ราคา snapshot ของรายการนั้น) หักทันทีตอนต่อเวลา |
| เงินคืน | prorate ตามเวลาจริงเป็นวินาที และคืนเป็นสตางค์ (อาจมีเศษสตางค์ในยอดเงิน) |

ตัวอย่างการคืนเงิน: เช่า 2 ชม. ราคา ฿40/ชม. (฿80) ใช้ไป 1 ชม. 20 นาที → เหลือ 40 นาที → คืน `round-half-up(8000 × 2400 / 7200) = 2667` สตางค์ (฿26.67)

### กติกาคืนเงินแบบละเอียด

1. **เริ่มนับเวลาแล้ว** (`startsAtUtc` มีค่า) และมี `endedAtUtc`: `usedMs = clamp(endedAt − startsAt, 0, paidSeconds×1000)` แล้ว `refund = round-half-up(paidSatang × (paidSeconds×1000 − usedMs) / (paidSeconds×1000))` เป็นสตางค์ (ปัดครึ่งขึ้น)
2. **ไม่เคยเริ่ม** (เช่น เครื่องเตรียมไม่สำเร็จ หรือถูกปิดก่อนเริ่ม): คืนเต็มจำนวนที่ชำระ
3. **ยังไม่สิ้นสุด** (`active`/`preparing`): ยังไม่คืน
4. เพดาน: คืนไม่เกินยอดที่ชำระและไม่เกินยอดที่ยังไม่เคยคืน; เรียกซ้ำไม่คืนซ้ำ (CAS ด้วย `settled_at IS NULL`)
5. หมดเวลาตามกำหนด → คืน 0; แอดมินเพิ่มเวลา (ฟรี) → คืน 0; แอดมินลดเวลา/ยกเลิก/ปิดเครื่อง/reboot/Agent ล้มเหลวหลังเริ่ม → คืนตามเวลาที่ไม่ได้ใช้

`paidSeconds = durationSeconds + Σ extension.additionalSeconds (สถานะ charged)` และ `paidSatang = amountSatang + extensionSatang` ตามที่บันทึกใน payment row (extension ที่ถูกปล่อย/คืนแล้วจะถูกหักออกจากยอดนี้)

## ที่เก็บข้อมูล

### Controller (schema 28)

Migration `025-lease-ended-at.sql` เพิ่ม `leases.ended_at INTEGER` (nullable) ใช้บันทึกเวลาสิ้นสุดจริงครั้งแรกเมื่อ lease ออกจากช่วง active
Migration `028-rental-power-lifecycle.sql` เพิ่ม `machines.availability` (`rentable`/`maintenance`/`disabled`), `machines.clearing_until_unix_ms`, `leases.wake_requested_at_unix_ms` และ `leases.wake_request_id` สำหรับรอบเช่าแบบ "จองก่อน แล้วลูกค้ากดเปิดเครื่องเอง":

| จุดเปลี่ยนสถานะ | `ended_at` |
| --- | --- |
| หมดเวลาตามกำหนด (active → ending) | `expires_at` |
| เตรียมเครื่องไม่ทัน preparation deadline | เวลาที่ตรวจพบ |
| Agent รายงานผลล้มเหลว | เวลาที่ตรวจพบ |
| แอดมินปิดเครื่อง / ยกเลิกการเช่า | เวลาที่คำขอถูกบันทึก |
| ตรวจพบ boot ใหม่ (reboot) | เวลาที่ตรวจพบ |
| Reconcile หลังบูต (preparing → failed / ending → completed) | เวลาที่ตรวจพบ |

`LeaseDto` เพิ่ม `EndedAtUtc` และ `PaymentId`; Controller มี endpoint สำหรับแอดมิน `GET /internal/leases?take=N` (1–500, ใหม่→เก่า) และ endpoint เจ้าของ/แอดมิน `GET /internal/leases/{id}` สำหรับอ่าน lease เดี่ยว


### จังหวะเวลาเปิดเครื่อง (boot grace 120 วินาที) และเคลียร์เครื่อง (60 วินาที)

- **Boot grace 120 วินาที (ไม่แสดงต่อลูกค้า):** เมื่อลูกค้ากดเปิดเครื่อง (lease `preparing` + `wake_requested_at_unix_ms`) และ Agent บูตขึ้นมา reconcile สำเร็จ Controller เปลี่ยน lease เป็น `active` ทันที แต่ตั้ง `starts_at = เวลาที่ Agent บูต + 120 วิ` และ `expires_at = starts_at + duration` (`BootReadyGraceSeconds` ใน `LeaseState.cs`) — หน้าลูกค้ายังคงเป็นการ์ด "กำลังเปิดเครื่องและรอเครื่องพร้อมใช้งาน" ต่อไปอีก 120 วินาทีโดยไม่มีการนับถอยหลังหรือข้อความแจ้งเวลา และการ์ดจะสลับข้อความสถานะทุก 4 วินาที (กำลังเปิดเครื่อง… → กำลังเตรียมการเชื่อมต่อ… → กำลังตรวจสอบสถานะเครื่อง… → กำลังเตรียมหน้าจอให้พร้อมใช้งาน… → กำลังตรวจสอบความพร้อมของระบบ… → เครื่องกำลังบูต… → เกือบพร้อมแล้ว…) เพื่อให้ลูกค้ารู้ว่าระบบยังทำงานอยู่ เพื่อให้เครื่องเตรียมตัวให้เสร็จก่อนเปิดหน้าจอเชื่อมต่อ; **ไม่มีการบล็อก pairing (`/pair`, `/pair/pending`) หรือ Parsec ระหว่างช่วงนี้** — เมื่อถึง `starts_at` หน้าจอเชื่อมต่อจึงเปิดพร้อมเวลาเช่าเต็มตามที่ซื้อ (เวลาเช่าไม่หายไปกับช่วง boot grace) — ฝั่งเว็บตรวจจาก `lease.state === "active" && startsAtUtc > now`
- **Clearing window 60 วินาที:** หลัง lease จบ (`ended_at`) เครื่องจะอยู่ในสถานะ `clearing` 60 วินาที (`CleanupGraceSeconds` ใน `LeaseState.cs`) ก่อนกลับมา `canRent` — หน้า PC Control แสดง "กำลังเคลียร์ 60 วิ"
`PaymentId` คือ idempotency key ของการสร้าง lease (ฝั่งเว็บใช้ `rental_payments.id` เป็นค่านี้) ซึ่ง Controller เก็บไว้ใน `lease_requests` (`scope='create:<userId>'`) และอ่านคืนผ่าน subquery โดยไม่เปลี่ยน schema/`user_version` — ผลคือ payment ทุกรายการ (รวมรายการเก่า) join กลับหา lease ได้ด้วย `lease.paymentId` แม้ `lease.id` จะเป็น GUID ที่ Controller สร้างเอง

### Auth DB (Next.js)

ตารางที่สร้างแบบ lazy ใน `src/lib/rental-payments.ts`:

- `rental_payments` — หนึ่งแถวต่อหนึ่งรายการเช่า: id (= Controller idempotency key), userId, machine snapshot, ราคา/ชั่วโมง (สตางค์, หาร 100 ลงตัว), duration, amount, extension seconds/amount, refunded, status (`pending`/`confirmed`/`rejected`), rejectReason, refundedAt/refundNote, settledAt, timestamps
- `rental_payment_requests` — idempotency ของการสร้างรายการ `(userId, requestKey) → paymentId + fingerprint`
- `rental_extension_payments` — การต่อเวลาแต่ละครั้ง `(paymentId, requestKey)` พร้อม `status` (`charged`/`released`)

ไม่มีการแก้ schema ของ better-auth และไม่เก็บข้อมูลบัตร/บัญชีธนาคาร

## Flow

### สร้างรายการ (`POST /api/rentals`)

1. ตรวจ session/origin, อ่าน `/internal/machines`, ตรวจว่าเครื่อง approved + `canRent` + ราคาเต็มบาท
2. เปิด immediate transaction ใน auth DB: ตรวจ idempotency → ตรวจยอดพอ → หักยอด → insert payment (`pending`) + request map
3. เรียก Controller `POST /internal/leases` ด้วย `idempotencyKey = payment.id`
4. ผลลัพธ์: สำเร็จ → `confirmed`; 4xx → คืนเงินเต็ม + `rejected`; 503/timeout → retry 2 ครั้งแล้วคง `pending` (ตอบ 503)
5. ยอดไม่พอ → HTTP 402 `insufficient-funds` โดยไม่สร้าง lease

### ต่อเวลา (`POST /api/my-leases/{id}/extend`)

1. บังคับ `additionalSeconds` เป็นพหุคูณของ 3600 และ 1–24 ชม.
2. อ่าน lease จาก Controller (`GET /internal/leases/{id}`) เพื่อ resolve `paymentId`; ตรวจว่าเป็นเจ้าของก่อนหักเงิน
3. หักเงิน + บันทึก extension (`charged`) ใน payment ที่ resolve ได้ (ไม่ใช่ lease id แบบสุ่ม)
4. เรียก Controller extend; 4xx → ปล่อย extension คืนเงินทันที; 503 → คงเงินที่หักไว้ (retry ด้วย key เดิมได้ ไม่หักซ้ำ) และส่วนที่ไม่ได้ใช้จะถูกคืนตอนสิ้นสุด
5. ถ้า Agent ไม่ ACK คำสั่ง `ApplyLease` จน command หมดอายุ Controller จะปลด optimistic lock (`pending_revision`) และ revive แถว outbox เดิมเมื่อต่อเวลาครั้งถัดไป จึงไม่ค้าง 409/ไม่ชน unique constraint

### คืนเงินอัตโนมัติ

`GET /api/my-leases`, `GET /api/rentals` และ `GET /api/admin/rentals` เรียก `settleRentalRefunds` ก่อนแสดงผล: หา payment ที่ `confirmed` และ `settled_at IS NULL` ที่ lease สิ้นสุดแล้ว → คำนวณ/คืนเงิน + mark settled (CAS กันคืนซ้ำ) แล้วจึงประกอบประวัติ

การจับคู่ lease กับ payment ใช้ `lease.paymentId` (idempotency key ของ create) เป็นหลัก และ fallback เป็น `lease.id` เฉพาะรายการเก่าที่ไม่มีข้อมูล; ถ้า lease จบแล้วแต่ยังไม่มี `endedAtUtc` ระบบจะยังไม่ mark settled เพื่อรอ end time จริง แล้วค่อยคืนในการอ่านครั้งถัดไป (ไม่คืน 0 ถาวร)

`GET /api/my-leases` คืน `{ leases, balanceSatang }` โดยอ่านยอดเงินหลัง settle — `/my-machines` จึงแสดงยอดเงินที่ได้รับคืนจาก poll (3 วิ) ได้ทันทีโดยไม่ต้องรอ session refetch และขึ้น notice "คืนเงินค่าเช่าที่ไม่ได้ใช้ … เข้ายอดเงินแล้ว"

`reconcilePendingRentals` จะลองสร้าง lease ซ้ำด้วย idempotency key เดิมเมื่อ payment ยัง `pending` (Controller คืน lease เดิมได้ถ้าสร้างสำเร็จไปแล้ว)

### ยกเลิกการเช่า (`POST /api/my-leases/{id}/cancel`)

เจ้าของยกเลิก lease ที่ `preparing`/`active` ได้: อ่าน lease เพื่อ resolve paymentId → เรียก Controller cancel (จับคู่ Sunshine/ปิดเครื่อง) → settle refund ทันที → คืน `{ lease, refundedSatang, paymentRefundedSatang, balanceSatang }`; ฝั่ง UI แสดงยอดคืนและอัปเดตยอดเงินทันที

### ประวัติการเช่า

- `GET /api/rentals` (เจ้าของ): `{ balanceSatang, controllerAvailable, summary, entries }` — ถ้า Controller ล่มจะ fallback แสดงข้อมูลการชำระเงินโดย `state: "unknown"` และ `controllerAvailable: false`
- `GET /api/admin/rentals` (แอดมิน): join lease ล่าสุด 500 รายการ + payment + ชื่อ/อีเมลสมาชิก; `summary` มีรายได้สุทธิ/คืนเงินทั้งหมดจาก payment table
- `GET /api/my-leases`: `{ leases, balanceSatang }` สำหรับหน้า `/my-machines` พร้อม `payment` ต่อรายการ (จับคู่ด้วย `paymentId`) และ entry `pending` สำหรับการเช่าที่ยังรอยืนยัน
- `/my-machines` กรองแสดงเฉพาะ `state=active`; รายการ `pending`/`preparing` แสดงเป็นแถบ "กำลังเตรียมเครื่อง" และการ์ดเปิดเครื่อง; รายการที่สิ้นสุดแล้วดูได้ที่ `/history`
- Parsec เป็น flow 2 รอบ: รอบแรกขออีเมลยืนยัน IP, รอบสองส่งด้วย `retryAttemptId` หลังลูกค้ายืนยันอีเมล (รายละเอียดใน [parsec.md](parsec.md))

## หน้าเว็บ

| หน้า | ลูกค้าเห็น |
| --- | --- |
| `/rent` | ราคาเต็มบาท/ชม., จำนวนชั่วโมงเต็ม, ยอดรวม, ยอดเงินคงเหลือ, ปุ่มยืนยันการเช่า (ต้อง login) — สถานะเครื่องอัปเดตแบบ realtime ผ่าน SSE และ fallback polling |
| `/my-machines` | แสดงเฉพาะเครื่องที่กำลังเช่า (state `active`); มี Tabs ตามชื่อเครื่องเมื่อเช่าหลายเครื่อง; สถานะ/เวลา/ราคา, ต่อเวลาผ่าน dialog, ยกเลิกพร้อมยอดคืน, เชื่อมต่อ Moonlight (PIN) หรือ Parsec (2 รอบ) ผ่าน dialog, ยอดเงินคงเหลืออัปเดตทุก poll |
| `/history` | 2 Tabs: ประวัติการเติมเงิน และประวัติการเช่า (เวลาเริ่ม–สิ้นสุดจริง, ยอดชำระ/คืน/สุทธิ, สถานะ, ค้นหา/กรอง/แบ่งหน้า) |
| `/admin/rentals` | Dashboard ประวัติการเช่า: stat cards, กราฟรายได้/จำนวน, ผู้เช่า/เครื่อง/เวลา/ยอดชำระ/คืน/สุทธิ, ค้นหา/กรอง/เรียง/แบ่งหน้า, รายละเอียด |

## Realtime machine list (`/rent`)

- `GET /api/machines/stream` เป็น Server-Sent Events แบบ public: hub เดียวใน process poll Controller ทุก 2 วิ (single-flight), hash รายการ public เป็น `version`, ส่ง `machines` event เมื่อเปลี่ยน, ส่ง `status` live/offline และ `heartbeat` ทุก 15 วิ; หยุด poll เมื่อไม่มีผู้ฟัง 30 วิ และ backoff 1→2→4→8→15 วิเมื่อ Controller ล่ม
- Client (`src/hooks/use-rental-machines.ts`) hydrate ด้วย `GET /api/machines` ตามเดิม แล้วเปิด EventSource; ถ้าใช้ไม่ได้/error/ขาด heartbeat จะ fallback polling ทุก 3 วิเฉพาะตอนแท็บ visible, คงรายการเดิมเมื่อ error และ reconnect เมื่อ focus/online/visible
- `GET /api/machines` ยังคง contract เดิม (array ของ public DTO) และใช้ `toPublicMachines()` ตัวเดียวกับ hub; dialog ฝั่ง client จะเตือนและ disable ปุ่มเมื่อเครื่องที่เลือกถูกเช่าไปแล้ว

## ข้อจำกัดและ edge cases

- ระบบเติมเงินออนไลน์อยู่ใน [topup.md](topup.md); ยังไม่มีใบเสร็จ/ภาษี
- การคืนเงินยังทำงานเมื่อมีผู้เปิดหน้า customer/admin ที่เรียก settle (`/my-machines` poll 3 วิ, `/history`, `/admin/rentals`) — ไม่มี background job; เมื่อไม่มีใครเปิดหน้า เงินจะถูกคืนตอนมีการอ่านครั้งถัดไป
- ถ้า Controller DB ถูก restore จนไม่มี lease แต่ payment ยัง confirmed ระบบจะไม่คืนเงินอัตโนมัติ (แสดง "ไม่ทราบสถานะ") — ควรตรวจกับ Controller ก่อน
- รายการเช่าที่สร้างก่อนมีระบบชำระเงิน (legacy) แสดงในประวัติโดยไม่มีตัวเลขเงินและต่อเวลาไม่ได้
- ฝั่งแอดมินดู lease ล่าสุด 500 รายการ; pagination ทั้งหมดเป็นงานอนาคต
- เงินคืนคิดตามเวลาจริงเป็นวินาที จึงอาจมีเศษสตางค์ในยอดเงินสมาชิก (การชำระเป็นบาทเต็มเสมอ)
- SSE hub ออกแบบสำหรับ single Node process (deployment ปัจจุบัน); ถ้าขยายหลาย instance แต่ละ process จะ poll ของตัวเอง

## คำสั่งตรวจสอบ

```powershell
# Controller: schema 25, migration, ended_at, whole-baht validation
dotnet test services\Controller.Tests

# Next: ledger + routes + UI
pnpm test:rentals

# typecheck / lint / build
pnpm exec tsc --noEmit
pnpm lint
pnpm build
```

ในฐานข้อมูล:
```powershell
# Controller
& 'C:\Users\User\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' -c "import sqlite3;c=sqlite3.connect(r'file:C:\Users\User\Documents\kamanraiderplay\data\controller.sqlite?mode=ro',uri=True);print(c.execute('pragma user_version').fetchone()[0]);print([r[1] for r in c.execute('pragma table_info(leases)')])"

# Auth DB: ตาราง/ยอดเงิน/รายการชำระ
& 'C:\Users\User\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' -c "import sqlite3;c=sqlite3.connect(r'file:C:\Users\User\Documents\kamanraiderplay\data\auth.sqlite?mode=ro',uri=True);print(c.execute('select id,balanceSatang from user limit 10').fetchall());print(c.execute('select status,amount_satang,refunded_satang from rental_payments order by rowid desc limit 10').fetchall())"
```
