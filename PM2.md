# PM2 — รัน web + controller แบบง่าย (รวม auto-start หลังรีบูต)

ไฟล์ `.bat` ทั้งหมดอยู่ในโฟลเดอร์โปรเจกต์ ดับเบิลคลิกได้เลย

## ใช้ครั้งแรก (ครั้งเดียว)

ดับเบิลคลิก **`pm2-setup.bat`** — ทำครบในครั้งเดียว:

1. ติดตั้ง pm2 (ถ้ายังไม่มี)
2. `pnpm install` + `pnpm build` (เว็บ)
3. `dotnet publish` Controller ไปที่ `services/Controller/bin/pm2`
4. `pm2 start ecosystem.config.cjs` + `pm2 save`
5. ติดตั้ง `pm2-windows-startup` — **หลังรีบูตเครื่อง web + controller จะกลับมารันเองอัตโนมัติ**

## หลังเครื่องรีบูต

- pm2 จะรัน `pm2 resurrect` อัตโนมัติ (โมดูล pm2-windows-startup) และเอา web + controller
  กลับมา — ไม่ต้องทำอะไร
- หมายเหตุ Windows: resurrect ทำงานตอน **logon เข้า Windows** ถ้าเป็นเครื่องแม่ที่ไม่มีคนนั่ง
  เปิด auto-logon ให้ด้วย (`netplwiz` → เอาติ๊ก "Users must enter a user name..." ออก)
- ถ้าแอป crash ระหว่างวัน pm2 จะ restart ให้เองอัตโนมัติ (ค่า default) — ไม่ต้องเปิดบ่อย ๆ

## ใช้ทุกวัน

| ไฟล์ | คำสั่ง pm2 เทียบเท่า | ทำอะไร |
|---|---|---|
| `pm2-status.bat` | `pm2 status` | ดูสถานะทั้ง 2 แอป |
| `pm2-start.bat` | `pm2 start ecosystem.config.cjs && pm2 save` | เริ่มทั้ง 2 แอป |
| `pm2-restart.bat` | `pm2 restart all` | รีสตาร์ท (หลัง pull/build ใหม่) |
| `pm2-stop.bat` | `pm2 stop all` | หยุดทั้ง 2 แอป |
| `pm2-logs.bat` | `pm2 logs` | ดู log รวม (Ctrl+C ออก) |
| `pm2-enable-boot.bat` | `pm2 install pm2-windows-startup && pm2 save` | เปิด auto-start หลังบูต (เผื่อทำแยก) |

คำสั่งอื่นที่ใช้บ่อย:

```bash
pm2 logs kamanrider-web        # log เฉพาะเว็บ
pm2 logs kamanrider-controller # log เฉพาะ controller
pm2 delete all                 # ลบออกจากรายการทั้งหมด
pm2 save                       # จำรายการปัจจุบันไว้ (ใช้หลัง start/delete)
pm2 resurrect                  # เอารายการที่ save ไว้กลับมา (ปกติระบบทำเองตอนบูต)
```

## การตั้งค่า

- **kamanrider-web** — รัน `server.mjs` (Next.js production + VNC gateway) พอร์ต `3000`
- **kamanrider-controller** — รัน `services/Controller/bin/pm2/Controller.exe`
  - ค่า config (InternalUrl / AgentUrl / DatabasePath / ServiceCredential / Wake ฯลฯ)
    อ่านจาก `.env.local` ตอน `pm2 start` — **ถ้าแก้ `.env.local` ภายหลัง**:
    ```bash
    pm2 delete all
    pm2-setup.bat      # หรือ: pm2 start ecosystem.config.cjs && pm2 save
    ```
  - ค่าเริ่มต้นเป็น `ASPNETCORE_ENVIRONMENT=Development` (ใช้ dev certificate สำหรับ https 7443)
    ถ้าเป็นเครื่อง production ให้แก้ใน `ecosystem.config.cjs` เป็น `Production`
    พร้อมใส่ `Kestrel__Certificates__Default__Path` / `__Password`
- หลัง `git pull` + `pnpm build` ใหม่ให้รัน `pm2-restart.bat`
- บนเครื่องแม่ที่มี Caddy อยู่แล้ว: Caddy (80/443) → `http://127.0.0.1:3000` ไม่ต้องเปลี่ยนอะไร
- อย่ารันพร้อมกันกับ Scheduled Task `KamenRaider Web` / `KamenRaider Controller`
  (ถ้าเคยใช้) — จะแย่งพอร์ตกัน ให้หยุด Task ก่อนใช้ pm2

## ไฟล์รันตรง (ไม่ผ่าน pm2)

| ไฟล์ | โหมด |
|---|---|
| `run-web.bat` | เว็บ dev (`pnpm dev`) |
| `run-web-prod.bat` | เว็บ production (`node server.mjs`, build ให้เองถ้ายังไม่มี) |
| `run-controller.bat` | Controller dev (`dotnet run`, อ่าน config จาก `.env.local`) |
