# คู่มือคำสั่ง — เครื่องแม่ (Mother) `192.168.1.100`

ไฟล์นี้ทำไว้ให้ **คัดลอกคำสั่งจากไฟล์นี้บนเครื่องนั้น** (ไม่ต้องคัดลอกจากแชท)
repo อยู่ที่ `C:\Users\PC\Desktop\KamanRider`

เปิดไฟล์นี้บนเครื่องนั้นด้วยคำสั่ง:

```powershell
notepad "$env:USERPROFILE\Desktop\KamanRider\docs\mother-setup-192.168.1.100.md"
```

> หมายเหตุ: ถ้าเพิ่ง `git pull` แล้วยังไม่เห็นไฟล์นี้ ให้รันคำสั่งในหัวข้อ 1 ก่อน

---

## 0) เปิด PowerShell ที่ repo

```powershell
cd "$env:USERPROFILE\Desktop\KamanRider"
```

ถ้าต้องรันคำสั่ง firewall ให้เปิด PowerShell แบบ **Run as Administrator** ด้วย

---

## 1) อัปเดตโค้ดให้ล่าสุด

```powershell
git pull
git log -1 --oneline
```

ต้องเห็น `4f5be6a` หรือใหม่กว่า ถ้า `git` ยังไม่รู้จัก ให้ปิดหน้าต่างนี้แล้วเปิดใหม่ (หรือ sign out/in หลังติดตั้ง Git)

---

## 2) แก้ปัญหา `dotnet` หาไม่เจอ (ทำทุกครั้งที่เปิดหน้าต่างใหม่)

```powershell
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
dotnet --version
```

ถ้ายังไม่เจอ ให้ค้นหา `dotnet.exe`:

```powershell
Get-ChildItem 'C:\Program Files\dotnet','C:\Program Files (x86)\dotnet',"$env:LOCALAPPDATA\Microsoft\dotnet","$env:USERPROFILE\.dotnet" -Filter dotnet.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
```

- ถ้าเจอ path ให้เก็บไว้ใช้ในข้อ 6:

```powershell
$dotnetExe = 'C:\Program Files\dotnet\dotnet.exe'
& $dotnetExe --list-sdks
```

- ถ้าไม่เจอไฟล์เลย = SDK ยังไม่ติดตั้งจริง ให้ลงใหม่:

```powershell
winget install --id Microsoft.DotNet.SDK.10 -e --accept-source-agreements --accept-package-agreements
```

หลังติดตั้งเสร็จ ให้รัน PATH refresh ด้านบนซ้ำ (หรือ sign out/in) แล้วตรวจ `dotnet --list-sdks` ต้องเห็น `10.0.x`

---

## 3) ตรวจเครื่องมืออื่น

```powershell
node --version
pnpm --version
git --version
```

ถ้า `pnpm` หาย:

```powershell
npm install -g pnpm@11.8.0
```

ถ้า `node` หาย:

```powershell
winget install --id OpenJS.NodeJS.LTS -e
```

แล้วปิด/เปิดหน้าต่างใหม่

---

## 4) ติดตั้ง dependencies

```powershell
pnpm install --frozen-lockfile
```

(ถ้าเคยรันแล้วจะเร็ว)

---

## 5) ตั้ง IP เครื่องนี้เป็น `192.168.1.100` (ถ้ายังไม่ได้ตั้ง)

ตั้งผ่าน GUI: **Settings → Network & internet → Ethernet → IP assignment = Manual**
- IP: `192.168.1.100`
- Subnet: `255.255.255.0`
- Gateway: `192.168.1.1`

ตรวจว่าได้ IP แล้ว:

```powershell
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.1.*' } | Select-Object InterfaceAlias,IPAddress
```

---

## 6) เตรียม clone (แก้ path env, ACL, archive DB ที่แนบมา)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Bootstrap-DevClone.ps1
```

ถ้าขึ้น `Missing tools: dotnet` ให้ระบุ path ตรง ๆ:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Bootstrap-DevClone.ps1 -DotnetPath 'C:\Program Files\dotnet\dotnet.exe'
```

ผลที่ต้องเห็น: `[ok] node/pnpm/dotnet`, dev HTTPS cert exists, updated .env.local, data DACL protected, archived Controller DB, AgentPackage SHA matches

---

## 7) ตั้งค่าเป็น Mother ที่ `192.168.1.100` และสตาร์ท

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Configure-MotherLan.ps1 -LanIp 192.168.1.100 -Start
```

ผลที่ต้องเห็น: สร้าง Controller certificate, `.env.local` updated (`http://192.168.1.100:3000`), เขียน launcher, `Controller health`, `Web (local) -> 200`

ถ้าแจ้งว่าพอร์ตถูกใช้ ให้ดู/ปิด process เก่า:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 5081,7443,3000 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
```

```powershell
Stop-Process -Id <pid> -Force
```

หรือรันสคริปต์ซ้ำด้วย `-Force`

---

## 8) Firewall (ถ้าสคริปต์แจ้งว่า not elevated)

เปิด **PowerShell as Administrator** แล้วรัน:

```powershell
New-NetFirewallRule -DisplayName 'KamenRaider Controller' -Direction Inbound -Protocol TCP -LocalPort 7443 -Action Allow -Profile Private
```

```powershell
New-NetFirewallRule -DisplayName 'KamenRaider Web' -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
```

---

## 9) ตรวจระบบ

```powershell
(Invoke-WebRequest http://127.0.0.1:3000/ -UseBasicParsing).StatusCode
```

```powershell
(Get-FileHash public\agent\AgentPackage.zip -Algorithm SHA256).Hash
```

เปิดเบราว์เซอร์บนเครื่องนั้น:

```text
http://192.168.1.100:3000/login
```

---

## 10) สร้าง/เลื่อนสิทธิ์ admin (ถ้ายังไม่มี)

1. สมัครบัญชีที่ `http://192.168.1.100:3000/login` ก่อน
2. กลับมาที่ PowerShell แล้วรัน (แก้ `you@kamanriderplay.com` เป็นอีเมลที่สมัคร):

```powershell
@'
const D = require('better-sqlite3');
const db = new D(process.argv[2]);
db.prepare("UPDATE user SET role='admin' WHERE email=?").run(process.argv[3]);
console.log(db.prepare('SELECT email, role FROM user').all());
'@ | Set-Content "$env:TEMP\promote-admin.cjs" -Encoding ASCII
```

```powershell
node "$env:TEMP\promote-admin.cjs" "$env:USERPROFILE\Desktop\KamanRider\data\auth.sqlite" "you@kamanriderplay.com"
```

3. sign out / sign in ใหม่ แล้วเปิด:

```text
http://192.168.1.100:3000/admin/machines
http://192.168.1.100:3000/admin/settings/sunshine
```

---

## 11) เปิด HTTPS สำหรับเว็บ (Cloudflare Tunnel หรือ Caddy)

เว็บ (หน้าแอดมิน + ไฟล์ติดตั้ง Agent) ต้องเป็น HTTPS ก่อนจึงจะสร้างคำสั่งติดตั้ง Agent ให้เครื่องลูกได้
ส่วน **Agent ↔ Controller (7443)** ยังวิ่งผ่าน LAN `192.168.1.100:7443` ด้วย self-signed cert ตามที่ตั้งไว้
(เครื่องลูกต้อง import `controller-root.cer`)

### 11.1 Cloudflare Tunnel (แนะนำถ้ามี domain บน Cloudflare)

**ใช้สคริปต์อัตโนมัติ (แนะนำ):** ต้องมี token จาก Dashboard ก่อน (ข้อ 2) แล้วรันใน **elevated PowerShell**:

```powershell
cd "$env:USERPROFILE\Desktop\KamanRider"
git pull
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Setup-CloudflareTunnel.ps1 -Domain kamanriderplay.com -TunnelToken '<PASTE_TOKEN_HERE>' -RestartWeb
```

สคริปต์จะ: ติดตั้ง/อัปเดต cloudflared service → หยุด web เก่า → ตั้ง `.env.local` เป็น `https://kamanriderplay.com` → สตาร์ท Controller/web → ตรวจ `/login` และ `/agent/AgentPackage.zip` → พิมพ์ checklist ที่เหลือใน Dashboard
(ดูก่อนได้ด้วย `-Plan`)

ถ้าอยากทำมือ ทุกขั้นอยู่ด้านล่าง:

1. ติดตั้ง cloudflared บนเครื่องแม่ (PowerShell ปกติ):

```powershell
winget install --id Cloudflare.cloudflared -e
cloudflared --version
```

2. สร้าง tunnel จาก Cloudflare Dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel**
   → เลือก **Cloudflared** → ตั้งชื่อ เช่น `kamanraider` → คัดลอก **token**

3. ติดตั้งเป็น Windows service (Run as Administrator):

```powershell
cloudflared service install <PASTE_TOKEN_HERE>
Start-Service cloudflared
Get-Service cloudflared
```

4. ใน Dashboard ของ tunnel → **Public Hostname → Add a public hostname**
   - Subdomain: เว้นว่าง (หรือใส่ `@` สำหรับ apex)
   - Domain: `kamanriderplay.com`
   - Service: **HTTP** → `127.0.0.1:3000`
   - บันทึก → Cloudflare สร้าง DNS record ให้อัตโนมัติ

5. ตรวจว่าออกจากภายนอกได้ (หลัง web รันอยู่):

```powershell
(Invoke-WebRequest https://kamanriderplay.com -UseBasicParsing).StatusCode
```

6. ตั้งค่าแอปให้ใช้ domain (แก้ `kamanriderplay.com` เป็นโดเมนจริง):

```powershell
cd "$env:USERPROFILE\Desktop\KamanRider"
git pull
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Configure-MotherLan.ps1 -LanIp 192.168.1.100 -WebHttpsOrigin https://kamanriderplay.com -Force -Start
```

สคริปต์จะตั้ง `BETTER_AUTH_URL`, `AGENT_INSTALL_BASE_URL`, `AGENT_PACKAGE_URL` เป็นโดเมน HTTPS
แต่คง `AGENT_CONTROLLER_URL=https://192.168.1.100:7443` ไว้สำหรับช่อง Agent
(ถ้า web เดิมรันอยู่ ให้หยุด process บนพอร์ต 3000 ก่อนเพื่อให้สคริปต์ start ใหม่ด้วย env ใหม่)

7. เปิด `https://kamanriderplay.com/login`

### 11.2 หลังมี HTTPS แล้ว

- ที่ **เครื่องลูก** (Run as Administrator) import certificate ของ Controller (ช่อง 7443):

```powershell
Import-Certificate -FilePath 'C:\path\to\controller-root.cer' -CertStoreLocation Cert:\LocalMachine\Root
```

ไฟล์ cert อยู่ที่เครื่องแม่:

```text
C:\Users\PC\Desktop\KamanRider\C:\ProgramData\KamenRaider\mother\controller-root.cer
```

- ใช้คำสั่งติดตั้ง Agent จาก `https://kamanriderplay.com/admin/machines` ไปรันบนเครื่องลูก (elevated)
- เครื่องลูกต้องเข้าถึง `192.168.1.100:7443` ได้ (LAN เดียวกัน + firewall เปิด)

### 11.3.1 ตั้งค่า Cloudflare ให้เครื่องลูกดาวน์โหลดไฟล์ได้ (สำคัญ)

Cloudflare อาจ challenge คำขอจาก PowerShell ของเครื่องลูก (ไม่ใช่ browser) ทำให้ดาวน์โหลด `Bootstrap-Agent.ps1`/`AgentPackage.zip` ไม่ได้ จาก Dashboard:

1. **SSL/TLS → Overview** ตั้งเป็น **Full** (หรือ Full strict ถ้า origin เป็น https) และเปิด **Always Use HTTPS**
2. **Security → WAF → Custom rules** สร้าง rule:
   - Name: `Skip challenge for agent install`
   - Expression: `(http.request.uri.path contains "/agent/")`
   - Action: **Skip** → เลือก **Browser Integrity Check**, **Security Level**, **Bot Fight Mode** (ตามที่มี)
3. ถ้ามี **Bot Fight Mode** เปิดอยู่ และยังไม่ผ่าน ให้ปิดชั่วคราวระหว่างทดสอบ (Security → Bots)
4. ตรวจ: เปิด `https://kamanriderplay.com/agent/AgentPackage.zip` ต้องได้ไฟล์ ZIP (ไม่ใช่หน้า HTML challenge)

### 11.3.2 Cloudflare Access สำหรับหน้าแอดมิน (แนะนำ)

- **Zero Trust → Access → Applications → Add an application → Self-hosted**
- Application domain: `kamanriderplay.com` และ path `admin*` (หรือทั้ง hostname)
- Policy: allow เฉพาะอีเมล/OTP ของคุณ
- ผล: `/admin/*` ต้องผ่าน Cloudflare Access ก่อนถึงหน้า login ของแอป

### 11.3 ความปลอดภัยเมื่อเปิดอินเทอร์เน็ต

- ควรใส่ **Cloudflare Access** ครอบ path `/admin*` (Zero Trust → Access → Applications) หรือทั้งเว็บ
- rotate secret ใน `.env.local` ก่อนใช้งานจริง (BETTER_AUTH_SECRET, CONTROLLER_SERVICE_CREDENTIAL, CONTROLLER_SUNSHINE_CREDENTIAL_KEY)
- อย่าเปิดพอร์ต 5081 (loopback) หรือ 7443 ออกอินเทอร์เน็ตผ่าน tunnel — ให้ Agent ใช้ LAN เท่านั้น
- ถ้าเครื่องลูกอยู่นอก LAN ต้องมีวิธีแยกสำหรับช่อง 7443 (เช่น cloudflared access บนเครื่องลูก หรือ VPN)

### 11.4 Caddy (ทางเลือก)

ถ้าไม่ใช้ Cloudflare Tunnel: ติดตั้ง Caddy เป็น HTTPS reverse proxy ก่อน แล้วรัน:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Configure-MotherLan.ps1 -LanIp 192.168.1.100 -HttpsWeb -Start
```

จากนั้นที่ **เครื่องลูก** (Run as Administrator) import certificate ของ Mother:

```powershell
Import-Certificate -FilePath 'C:\path\to\controller-root.cer' -CertStoreLocation Cert:\LocalMachine\Root
```

ไฟล์ cert อยู่ที่เครื่องแม่:

```text
C:\Users\PC\Desktop\KamanRider\C:\ProgramData\KamenRaider\mother\controller-root.cer
```

แล้วใช้คำสั่งติดตั้ง Agent ที่สร้างจากหน้า `/admin/machines` ไปรันบนเครื่องลูก (elevated)

> รายละเอียด Caddy/HTTPS ดู `docs/production-commands.md`

---

## 12) Troubleshooting

### `dotnet` ยังไม่เจอ
ทำหัวข้อ 2 ซ้ำ หรือระบุ `-DotnetPath` ในหัวข้อ 6

### `The Controller database directory must have a protected DACL`
รัน Bootstrap ซ้ำ (หัวข้อ 6) แล้วรัน Configure อีกครั้ง

### Controller ขึ้นไม่สำเร็จ: `Untrusted principal 'S-1-5-…' has write … on 'C:\KamenRaider'` หรือ `The restore epoch sidecar owner or DACL is not protected`
Controller ตรวจ ACL แบบ fail-closed: **ห้ามให้ user `PC` มีสิทธิ์เขียนบน `C:\KamenRaider`, `C:\KamenRaider\Data` หรือ `controller.sqlite.restore-epoch`** และห้ามรัน `Controller.exe` เอง/ผ่าน PM2 ในนาม user — ต้องรันผ่าน scheduled task `KamenRaider Controller` (SYSTEM) เท่านั้น ถ้าเผลอให้สิทธิ์/รันเองแล้วขึ้น error นี้ ให้แก้:
```powershell
# ตัวอย่าง: เอา user PC ออกจาก C:\KamenRaider (ปรับชื่อเครื่องถ้าไม่ใช่ DESKTOP-S4BGS8G)
icacls C:\KamenRaider /remove "$env:COMPUTERNAME\PC"
# sidecar ต้องเป็นของ SYSTEM + DACL protected (SYSTEM/Administrators เท่านั้น)
icacls C:\KamenRaider\Data\controller.sqlite.restore-epoch /setowner "NT AUTHORITY\SYSTEM"
icacls C:\KamenRaider\Data\controller.sqlite.restore-epoch /inheritance:r /grant:r "NT AUTHORITY\SYSTEM:(F)" "BUILTIN\Administrators:(F)"
```
จากนั้น `Start-ScheduledTask -TaskName 'KamenRaider Boot Guard'` (จะ start Controller → ack quarantine → start Web) แล้วดู `service-guard.log`

### Controller ไม่ขึ้น / พอร์ตชน
ดู process ด้วยคำสั่งในหัวข้อ 7 แล้ว `Stop-Process` หรือรันซ้ำด้วย `-Force`

### Web ไม่ขึ้น (`Web did not start listening`)
1. ตรวจก่อนว่าอาจ start ช้า/ฟังพอร์ตอื่น:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,3001 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
Get-Process node -ErrorAction SilentlyContinue | Select-Object Id,StartTime
```

2. อ่าน log ของ web (ตั้งแต่ commit ใหม่ สคริปต์เขียน log ไว้):

```powershell
Get-Content .\C:\ProgramData\KamenRaider\mother\web-dev.log -Tail 50
```

3. สตาร์ท web เองแบบเห็น error ชัด ๆ:

```powershell
cd "$env:USERPROFILE\Desktop\KamanRider"
pnpm dev
```

หรือใช้ตัวที่สคริปต์สร้างให้ (มี log):

```powershell
.\C:\ProgramData\KamenRaider\mother\web-dev.cmd
```

แล้วอ่าน log:

```powershell
Get-Content .\C:\ProgramData\KamenRaider\mother\web-dev.log -Tail 50
```

4. สาเหตุที่พบบ่อย:
- **อย่ารัน web ผ่าน PM2 ซ้อนกับ scheduled task `KamenRaider Web`** — ทั้งคู่ฟังพอร์ต 3000 จะได้ `EADDRINUSE`; production ใช้ `KamenRaider Web` (SYSTEM) ตัวเดียว ถ้าเคยตั้ง PM2 ไว้ให้ `pm2 stop kamanrider-web` / `pm2 delete kamanrider-web`
- `Port 3000 is in use` → ปิด process เดิม (หัวข้อ 7)
- `Cannot find module 'next'` / module หาย → `pnpm install --frozen-lockfile`
- `EPERM`/`EACCES` ที่ `.next` → ปิด node ทั้งหมดแล้วลบโฟลเดอร์ `.next` (`Remove-Item .next -Recurse -Force -ErrorAction SilentlyContinue`) แล้ว start ใหม่
- เปิดในหน้าต่าง elevated แล้ว path ของ pnpm หาย → เปิดหน้าต่างใหม่ (ไม่ elevated) หรือรัน `pnpm --version` ก่อน

5. หลัง web ขึ้นแล้ว รันซ้ำแบบมี log/ตรวจให้:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Configure-MotherLan.ps1 -LanIp 192.168.1.100 -Force -Start
```

(ถ้า Controller ยังรันอยู่ สคริปต์จะข้ามการ start Controller และเริ่มเฉพาะ web)


### Controller restart / reboot แล้ว Agent sync ไม่ได้ (409)
Controller ออกแบบให้ **restart ทุกครั้งที่ยังมี DB เดิม → เข้า global restore quarantine** (sync 409, เช่า/สั่งงานไม่ได้)

**ตอนนี้มีระบบกู้ตอนบูตอัตโนมัติแล้ว** (scheduled tasks, รันเป็น SYSTEM):
- `KamenRaider Boot Guard` — trigger **At startup**: รอ Controller healthy (start `KamenRaider Controller` ให้ถ้ายังไม่รัน) → รัน `Acknowledge-ControllerRestart.ps1 -RepoRoot C:\Users\PC\Desktop\KamenRider` (ทำ verified online backup แล้วเคลียร์ quarantine) → start `KamenRaider Web` ถ้าพอร์ต 3000 ยังไม่ตอบ → เขียน log ที่ `C:\ProgramData\KamenRaider\logs\service-guard.log`
- `KamenRaider Guard` — trigger **ทุก 2 นาที**: ถ้า Controller healthy จะเรียก ack helper ซ้ำ (no-op ถ้าไม่ติด quarantine) ไว้กู้กรณี Controller crash-restart เอง; **ไม่ start/stop service** จึงไม่ชนกับ deploy/maintenance
- `KamenRaider Controller` / `KamenRaider Web` — boot trigger + StartWhenAvailable + restart 3 ครั้ง/1 นาที
- source ของ guard script อยู่ใน repo: `scripts/agent/dev/Service-Guard.ps1` (คัดลอกไปที่ `C:\ProgramData\KamenRaider\mother\Service-Guard.ps1`)

ถ้า reboot/ไฟดับแล้วยังไม่ขึ้นเอง ให้ดู `C:\ProgramData\KamenRaider\logs\service-guard.log`, scheduled tasks (`Get-ScheduledTask -TaskName 'KamenRaider*'`) และ Event Log `Application` source `.NET Runtime` ก่อน

**A) เก็บข้อมูลเครื่องไว้ (แนะนำ)** — manual fallback ถ้า guard ไม่ได้ทำงาน:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\ProgramData\KamenRaider\mother\Acknowledge-ControllerRestart.ps1
```
(หรือ `scripts\agent\dev\Acknowledge-ControllerRestart.ps1 -RepoRoot C:\Users\PC\Desktop\KamenRider`)
สคริปต์จะสำรอง DB (verified online backup) → เคลียร์ quarantine บน DB จริง → machine list ยังอยู่ครบ, Agent sync กลับมาภายในไม่กี่วินาที (เฉพาะกรณี restart/ไฟดับ ไม่ใช่ restore/rollback)

**B) ล้าง DB เริ่มใหม่** (ถ้า DB เสียหรือต้องการเริ่มสะอาด):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\ProgramData\KamenRaider\mother\Reset-ControllerDatabase.ps1
```
สคริปต์จะ archive DB ไว้ที่ `C:\KamenRaider\db-archive\<เวลา>-manual-reset` แล้ว start Controller ใหม่ด้วย DB ว่าง (quarantine=0) — แต่ **machine list หาย** ต้องขอ install command ใหม่และติดตั้งซ้ำเครื่องลูก (ตอบ `y`; identity เดิมถูกเก็บทำให้เว็บอัปเดตเครื่องเดิม)
### Agent sync 409 / quarantine
อย่าใช้ DB ที่แนบมากับ repo — ให้ Bootstrap archive แล้วปล่อยให้ Controller สร้าง DB ใหม่ (หัวข้อ 6)

### เปิดเว็บจากเครื่องอื่นไม่ได้
ตรวจ firewall หัวข้อ 8 และตรวจว่าเครื่องนั้นได้ IP `192.168.1.100` จริง (หัวข้อ 5)

### Certificate หมดอายุ/อยากสร้างใหม่
ลบไฟล์นี้แล้วรัน Configure ซ้ำ:

```powershell
Remove-Item .\C:\ProgramData\KamenRaider\mother\cert.json -Force
```

### ต้องการ stop stack ที่รันอยู่
```powershell
Get-NetTCPConnection -State Listen -LocalPort 5081,7443,3000 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
```

```powershell
Stop-Process -Id <pid> -Force
```

---

## 13) เริ่มใหม่ทั้งหมด (ถ้าอยากล้างข้อมูลทดสอบ)

```powershell
Get-NetTCPConnection -State Listen -LocalPort 5081,7443,3000 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
```

```powershell
Stop-Process -Id <pid> -Force
```

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Force .\.next-local\reset-$stamp | Out-Null
Move-Item .\data\controller.sqlite,.\data\controller.sqlite.restore-epoch,.\data\controller.sqlite.active.lock,.\data\controller.sqlite.maintenance.lock -Destination ".\.next-local\reset-$stamp" -Force -ErrorAction SilentlyContinue
```

> ถ้าคำสั่งด้านบน path ไม่ถูก ให้ใช้เวอร์ชันนี้แทน:

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Move-Item .\data\controller.sqlite* -Destination (New-Item -ItemType Directory -Force ".\.next-local\reset-$stamp").FullName -Force -ErrorAction SilentlyContinue
```

แล้วกลับไปเริ่มที่หัวข้อ 6 อีกครั้ง

---

## 14) หมายเหตุความปลอดภัย

- `.env.local` และ `data/` ใน repo นี้เป็นข้อมูลทดสอบที่มี secret จริงจากเครื่อง dev — **rotate secret ก่อนใช้งานจริง**
- ไฟล์ cert/รหัส PFX อยู่ที่ `C:\ProgramData\KamenRaider\mother\` (อยู่ในเครื่องเท่านั้น)
- repo นี้ private แต่ค่าที่เคย push อยู่ใน git history แล้ว ตามที่ตกลงกันไว้
