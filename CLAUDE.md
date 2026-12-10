# Cream Rewards — ระบบสะสมแต้มแลกรางวัลพนักงาน

เว็บแอปสะสมแต้ม/แลกรางวัลของพนักงาน แบ่งผู้ใช้เป็น 2 บทบาท:
- **พนักงาน (employee)** → ใช้งานแบบ **มือถือ (mobile)** เสมอทุกขนาดจอ
- **แอดมิน/HR (admin)** → ใช้งานแบบ **เดสก์ท็อป (desktop)** มี sidebar

---

## Tech stack

- **React (Create React App / react-scripts)** — ไม่ใช่ Vite
- **React Router v6** — routing
- **Firebase** — Authentication (Google เท่านั้น) + Cloud Firestore
- **Cloudinary** — เก็บรูป/ไฟล์ (รูปหลักฐานการแลก, PDF ประกาศ) แบบ unsigned upload
- **pdf-lib** — เช็คจำนวนหน้า PDF ตอนแนบประกาศ
- ฟอนต์: **Nunito** (หลัก) + **Itim** (ข้อความน่ารัก/กล่องคำพูด) จาก Google Fonts

---

## การรัน / ตั้งค่า

```bash
npm install
npm start        # dev server ที่ http://localhost:3000
```

### ไฟล์ `.env` (ต้องมี — React อ่านตอน start เท่านั้น แก้แล้วต้อง restart)
```
REACT_APP_FIREBASE_API_KEY=...
REACT_APP_FIREBASE_AUTH_DOMAIN=anin-reward-point.web.app   # ⚠️ ต้องเป็นโดเมนที่ใช้งานจริง ไม่ใช่ *.firebaseapp.com (ดูหัวข้อ Error ท้ายไฟล์)
REACT_APP_FIREBASE_PROJECT_ID=...
REACT_APP_FIREBASE_STORAGE_BUCKET=...
REACT_APP_FIREBASE_MESSAGING_SENDER_ID=...
REACT_APP_FIREBASE_APP_ID=...
REACT_APP_CLOUDINARY_CLOUD_NAME=...
REACT_APP_CLOUDINARY_UPLOAD_PRESET=...   # ต้องเป็น Unsigned preset
```

### สิ่งที่ต้องตั้งค่าฝั่ง Cloud
1. **Firebase Auth** → เปิด Google sign-in + ใส่ domain ใน Authorized domains
2. **Google Cloud OAuth client** → ต้องเพิ่ม redirect URI ของโดเมนจริงเอง (คนละที่กับข้อ 1!) ดูหัวข้อ **Error ที่เคยเจอ** ท้ายไฟล์
3. **Firestore Rules** → publish เนื้อหาจาก `firestore.rules`
4. **Cloudinary** → unsigned upload preset + เปิด "Allow delivery of PDF and ZIP files" (สำหรับ PDF ประกาศ)
5. **Bootstrap admin คนแรก** → สร้าง doc ใน `employees` ด้วยมือ (Document ID = อีเมล, role = `admin`)

### Deploy (Firebase Hosting)
- โปรเจกต์: `reward-point-2b56d` (เจ้าของ Console: mnswysk@gmail.com) — config ใน `firebase.json` + `.firebaserc`
- Hosting site = **`anin-reward-point`** → URL `https://anin-reward-point.web.app`
- `firebase.json` ผูก `firestore.rules` ไว้ → deploy เว็บ+rules พร้อมกัน, SPA rewrite ทุก path → `/index.html`
- คำสั่ง: `npm run build` → `firebase deploy --only "hosting,firestore:rules"` (PowerShell ต้องใส่ quote รอบ list)
- ⚠️ โดเมน site เพิ่มเติม (`anin-reward-point.web.app`) ต้องเพิ่มใน **Auth → Authorized domains** เอง ไม่งั้น Google login ไม่ผ่าน
- **Cache headers ใน `firebase.json`** — `**` (ทุก path → SPA rewrite เป็น index.html) ตั้ง `no-cache`, ส่วน `/static/**` (ชื่อไฟล์มี hash) ตั้ง `immutable` 1 ปี
  - เหตุผล: ค่า default ของ Firebase Hosting คือ `max-age=3600` ทำให้มือถือค้างบันเดิลเก่าได้ถึง 1 ชม. หลัง deploy (เคยทำให้ `authDomain` เก่าค้างจน debug หลงทาง)
  - ⚠️ Firebase จับคู่ header จาก **path ที่ร้องขอ** ไม่ใช่ไฟล์ปลายทาง → ตั้ง `source: "/index.html"` **ไม่มีผล** กับการเปิด `/` ต้องใช้ `**`
- **ตรวจผล deploy จริงได้ด้วย curl** (อย่าเดา):
  ```bash
  curl -s https://anin-reward-point.web.app/ | grep -o 'main\.[a-z0-9]*\.js'          # index.html ชี้บันเดิลไหน
  curl -s https://anin-reward-point.web.app/static/js/main.XXXX.js | grep -o 'authDomain:"[^"]*"'
  curl -s -I https://anin-reward-point.web.app/ | grep -i cache-control
  ```

---

## โครงสร้างไฟล์

```
public/                 # รูปไอคอน/โลโก้ (icon.png, Home.png, Megaphone.png, iconcheck.png ฯลฯ)
src/
  index.js, index.css   # entry + CSS+theme ทั้งหมด (ตัวแปรสี + คลาส utility)
  App.jsx               # router + guard (RequireAuth / RequireAdmin)
  firebase.js           # init firebase (auth, db)
  cloudinary.js         # uploadFileToCloudinary() — รูป/PDF
  context/AuthContext.jsx
  components/
    Layout.jsx          # ตัวกำหนด desktop sidebar vs mobile (forceMobile)
    Sidebar.jsx         # Sidebar / MobileNav (drawer) / BottomNav
  pages/
    Login.jsx
    Dashboard.jsx       # [mobile] หน้าหลักพนักงาน — แลกรางวัล
    Announcements.jsx   # [mobile] ประกาศ (ฝั่งพนักงาน)
    History.jsx         # [mobile] ประวัติการแลก (ฝั่งพนักงาน)
    Admin.jsx           # [desktop] ภาพรวม
    AdminEmployees.jsx  # [desktop] จัดการพนักงาน
    AdminRewards.jsx    # [desktop] จัดการรางวัล
    AdminApprovals.jsx  # [desktop] อนุมัติของรางวัล
    AdminAnnouncements.jsx # [desktop] จัดการประกาศ
    AdminHistory.jsx    # [desktop] ประวัติทั้งหมด + audit log
    MobilePreview.jsx   # [desktop] พรีวิวหน้าจอพนักงานในกรอบมือถือ
```

---

## ระบบล็อกอิน (AuthContext.jsx)

- **Google sign-in อย่างเดียว** — ใช้ **`signInWithRedirect`** (ไม่ใช่ `signInWithPopup`) + `getRedirectResult()` ตอน mount เพื่อดักerror ที่เด้งกลับมา
  - ⚠️ **ห้ามเปลี่ยนกลับเป็น popup** — popup ต้องใช้ `sessionStorage` ข้าม origin ซึ่ง iOS Safari (ITP) พาร์ทิชันทิ้ง → error `auth/missing-initial-state`
  - ใช้คู่กับ `authDomain` ที่เป็น **origin เดียวกับเว็บ** เท่านั้นถึงจะทำงาน (ดูหัวข้อ Error ท้ายไฟล์)
- จับคู่พนักงานด้วย **อีเมล** → `employees/{อีเมล}`
- ถ้าล็อกอินแล้วยังไม่มี employee doc → เข้าสู่ขั้น **ผูกบัญชีครั้งแรก**: กรอก **รหัสพนักงาน** → ดึงข้อมูลจาก `pendingEmployees/{รหัส}` มาสร้าง `employees/{อีเมล}` แล้วลบ pending
- `profile.role === 'admin'` → เป็นแอดมิน
- `patchProfile()` — อัปเดตแต้มในหน้าจอทันทีหลังแลก (ไม่ต้อง refresh)
- **redirect หลัง login เป็นแบบ declarative** — `Login.jsx` ไม่เรียก `navigate()` เอง (จะ race กับ `onAuthStateChanged` ที่ยัง `getDoc` profile ไม่เสร็จ → เด้งกลับ login ต้องกด 2 รอบ) แต่ใช้ `if (user) return <Navigate to="/" replace />` รอจน profile พร้อมแล้วค่อยพาเข้าหน้าหลัก
- **หน้า login มีตัวการ์ตูนเคลื่อนไหว** `iconmove.webp` (พื้นหลังโปร่งใส 160×160px) แทน emoji เดิม
- **ไม่มีปุ่ม "เข้าสู่ระบบด้วย Google" แล้ว** — กดที่ **รูป `loginmain.png`** (ครอบด้วย `<button>` เพื่อโฟกัส/กดด้วยคีย์บอร์ดได้) เพื่อเรียก `signInWithRedirect`; ตอนกำลังโหลดรูปจางลง + ขึ้น "กำลังเข้าสู่ระบบ..."
- **ขั้นผูกบัญชีครั้งแรก** — ใช้รูป `linkcard.png` เป็นพื้น + **ช่องกรอกรหัสซ้อนทับบนรูป** (`position: absolute`, ปรับ `bottom`/`width`/`padding`/`fontSize` ให้ตรงช่องว่างในรูป); รหัสบังคับ **ตัวพิมพ์ใหญ่เสมอ** (`toUpperCase()` + `textTransform: uppercase`); **ไม่มีปุ่มยืนยัน** — กด Enter ในช่องเพื่อ submit (ขึ้น "กำลังผูกบัญชี..." ตอนโหลด) + ปุ่ม "← ใช้บัญชี Google อื่น"
- **iconmove.webp ซ้อนทับบนการ์ด** (marginBottom ติดลบ) ให้การ์ตูนนั่งบนการ์ด
- **ล็อกไม่ให้หน้า login เลื่อน** — `useEffect` ตั้ง `body.overflow = hidden` ตอนเข้าหน้า (คืนค่าเมื่อออก) + container `height: 100dvh; overflow: hidden`

---

## โครงสร้างข้อมูล Firestore

| Collection | Doc ID | ฟิลด์สำคัญ |
|------------|--------|-----------|
| `employees` | อีเมล | name, email, department, points, role(`admin`/`employee`), code, createdAt |
| `pendingEmployees` | รหัสพนักงาน | name, code, department, points, role, createdAt (รอผูกบัญชี) |
| `rewards` | auto | name, description, pointCost, stock, unlimited, type(`normal`/`special`), emoji, image, requireProof, createdAt |
| `transactions` | auto | employeeId(=อีเมล), employeeName, rewardId, rewardName, pointsUsed, status, approval, proofUrl, note, createdAt |
| `announcements` | auto | title, body, pdfUrl, pdfName, createdAt |
| `auditLogs` | auto | action, txId, employeeName, rewardName, detail, by, at (เก็บถาวร แก้/ลบไม่ได้) |
| `settings` | `redeem` | open(เปิด/ปิดการแลก master), enabled(ล็อกเวลา), hour, minute, dateY/dateM/dateD (admin ตั้งในหน้าจัดการรางวัล) |

### ⚠️ ข้อตกลงเครื่องหมาย `pointsUsed` (สำคัญมาก)
- **แลกรางวัล** → `pointsUsed` เป็น **บวก** (ใช้แต้มไป)
- **admin เพิ่มแต้ม** → `pointsUsed` เป็น **ลบ** (ได้รับ)
- **admin หักแต้ม** → `pointsUsed` เป็น **บวก**
- ผลต่อยอดแต้มพนักงาน = `-pointsUsed` เสมอ

### สถานะ `approval` (เฉพาะรายการแลกรางวัล)
`รออนุมัติ` → `อนุมัติแล้ว` / `ปฏิเสธ` (ปฏิเสธจะคืนแต้ม + คืนสต็อก)

---

## 📱 หน้า MOBILE (พนักงาน)

พนักงานถูกบังคับเป็น layout มือถือเสมอ (`forceMobile` ใน `Layout.jsx`) — ซ่อน sidebar เดสก์ท็อป, แสดง topbar (แบนเนอร์ `texttopbar.png` กดเปิด drawer) + bottom nav

### เมนูล่าง (BottomNav) — `NAV_EMPLOYEE`
1. **หน้าหลัก** (Home.png) → `/dashboard`
2. **ประกาศ** (Megaphone.png) → `/announcements` — มี **badge ตัวเลข** ประกาศที่ยังไม่อ่าน
3. **ประวัติการแลก** (logocheck.png) → `/history`

> กล่องคำพูด (speech bubble) ทั้ง 3 หน้า mobile ใช้ **รูปข้อความ** แทนตัวอักษร (PNG โปร่งใส + คลาส `.img-glow` เรืองนีออน): หน้าหลัก = `testtext.png`, ประกาศ = `textreward.png`, ประวัติ = `texthistory.png`

### Drawer (แฮมเบอร์เกอร์ / กด topbar)
แบบ compact: โลโก้ (iconsleep.png) + กล่องคำพูด + การ์ดข้อมูล (ชื่อ/แผนก/รหัสพนักงาน) + ปุ่มออกจากระบบ

### Dashboard.jsx (หน้าหลัก)
- ทักทาย + รูปโลโก้ + กล่องคำพูด (speech bubble)
- **ชิปแต้มคงเหลือ** — พื้นเป็นรูป `pointchip.png` (width 100%) + **ตัวเลขแต้มซ้อนทับ** (`position: absolute`, ปรับ `right`/`top`) มีแสงนีออน (`.neon-glow`) → **กดเพื่อดู popup "แต้มที่ได้รับเดือนนี้"** (jelly in/out)
- รางวัลแยก 2 กลุ่ม: **🌟 รางวัลพิเศษ** (badge pulse) / **🎁 รางวัลปกติ**
- การ์ดรางวัล (ฟอนต์ Itim ทั้งการ์ดรวมปุ่มแลก): รูป/emoji, ป้ายสต็อก (ขาว), ป้ายประเภท, รายละเอียด, ราคาแต้ม, ปุ่มแลก
  - แต้มไม่พอ → ปุ่ม "แต้มไม่พอ!" กดแล้วเด้ง popup "แต้มไม่พอ!" (รูป `iconcry.png`, ฟอนต์ Itim ทั้งการ์ดรวมปุ่ม)
  - **admin ปิดการแลก** (`open: false`) → ปุ่ม disable แสดง "🔴 งดแลกชั่วคราว"
  - **ยังไม่ถึงเวลาเปิดแลก** → ปุ่ม disable แสดง "⏰ เปิดแลก HH:MM น." (หรือ DD/MM HH:MM ถ้ากำหนดวัน) — อ่านค่าจาก `settings/redeem`, เช็คทุก 30 วิ เปิดเองตอนถึงเวลา
  - **หมดแล้ว / มีคนแลกตัดหน้า** → ปุ่ม "หมดแล้ว" กดได้ (ไม่ disable) เด้ง popup "ไม่ทันจ้า! มีคนตัดหน้า" (รูป `iconlol.png`, modal-slideup) — ดักจาก error `'ของหมดแล้ว'` ใน transaction ด้วย
  - **ยังมีรายการรออนุมัติของชิ้นนั้นค้างอยู่** → ปุ่ม disable แสดง `"รออนุมัติอยู่"` (ต้องรอ HR อนุมัติหรือปฏิเสธก่อนถึงจะแลกชิ้นเดิมเพิ่มได้) + ล็อก `useRef` กันแตะปุ่มยืนยันเบิ้ล + query เช็คซ้ำกับ Firestore ก่อนยิง transaction
  - รางวัล `requireProof` → ต้องแนบรูปหลักฐาน (Cloudinary) ก่อนยืนยัน
- แลกแล้ว → หักแต้ม + ลดสต็อก + สร้าง transaction (`approval: 'รออนุมัติ'`) **ใน `runTransaction` เดียว (atomic)** ด้วย `tx.set` — กันกรณีแต้มหายแต่ไม่มีประวัติ; เด้ง **Popup แลกรางวัลสำเร็จ** (รูป `iconcheck.png`, `.modal-slideup`) แสดงชื่อรางวัล/แต้มที่ใช้/แต้มคงเหลือ/สถานะรอ HR อนุมัติ พร้อมปุ่ม "ดูประวัติการแลก" และ "ตกลง"
- popup แจ้งเตือนเมื่อ admin อนุมัติ (จำด้วย localStorage `approvedSeen_<email>`)

### Announcements.jsx (ประกาศ)
- โลโก้ iconmegaphone.png + กล่องคำพูด, ฟอนต์ทั้งหน้าเป็น Itim
- แสดงประกาศ + ถ้ามี PDF (หน้าเดียว) แสดงเป็นรูป (Cloudinary `pg_1` render) + ลิงก์เปิดต้นฉบับ

### History.jsx (ประวัติการแลก)
- โลโก้ iconcheck.png + กล่องคำพูด
- แสดงรายการที่ **แลกรางวัลเอง (มี `rewardId`)** + **รายการที่ admin บันทึกแทนให้ (`addedByAdmin`)** — ไม่รวมแค่ admin ปรับแต้มเฉยๆ
  - ⚠️ เดิมกรองด้วย `t.rewardId` อย่างเดียว ทำให้รายการที่ admin กด "➕ เพิ่มรายการ" (ซึ่ง `rewardId: null`) **ไม่ขึ้นในมือถือ** — ต้องกรองด้วย `t.rewardId || t.addedByAdmin`
- การ์ด "แต้มที่ใช้ไป" (ไม่นับรายการที่ `approval === 'ปฏิเสธ'`) + รายการพร้อมวันที่/เวลา และ **สถานะอนุมัติ** (รออนุมัติ/อนุมัติแล้ว/ปฏิเสธ — รายการปฏิเสธขีดฆ่าแต้มพร้อมระบุ "คืนแต้มแล้ว")

---

## 🖥️ หน้า DESKTOP (admin)

admin เห็น sidebar ซ้าย (เมนูเต็ม) — บนจอแคบจะกลายเป็น topbar+drawer

### เมนู sidebar — `NAV_ADMIN`
- 📊 Overview → `/admin`
- 👥 พนักงาน → `/admin/employees`
- 🎁 จัดการรางวัล → `/admin/rewards`
- ✅ อนุมัติของรางวัล → `/admin/approvals`
- 📢 จัดการประกาศ → `/admin/announcements`
- 📜 ประวัติทั้งหมด → `/admin/history`
- หมวด "มุมมองพนักงาน" → 📱 พนักงาน (แสดงผล) → `/admin/preview`

### Admin.jsx (ภาพรวม)
รายการล่าสุด (แสดงวันที่/เวลา + ป้ายสถานะอนุมัติ + ขีดฆ่าแต้มหากปฏิเสธ) + อันดับแต้มสะสม (กรอง admin ออก, โชว์ 10 คน) + สต็อกรางวัล (เอาการ์ดสถิติ stat-card ออกแล้ว)

> หน้า admin ทุกหน้า **เอาหัวข้อ (page-title/page-sub) ออกแล้ว** — หน้าที่มีปุ่ม (จัดการพนักงาน/รางวัล/ประกาศ) เก็บปุ่มไว้ชิดขวาด้วย `<div />` ว่างใน page-header

### AdminEmployees.jsx (จัดการพนักงาน)
- เพิ่มพนักงานด้วย **รหัสพนักงาน** (ไม่ต้องรู้อีเมล) → สร้าง `pendingEmployees/{รหัส}`; ช่อง "แผนก" เป็น **dropdown** (optgroup ตาม `DEPT_GROUPS`)
- ตารางรวม "เข้าระบบแล้ว" + "รอผูกบัญชี" — **แยกกลุ่มตามแผนก** (Sale / Warehouse / Office / อื่นๆ) มีแถวหัวกลุ่ม + จำนวนคน; เทียบแผนกแบบไม่สนตัวพิมพ์เล็ก/ใหญ่ (`groupOfDept`)
  - `DEPT_GROUPS` (module-level): **Sale** = Pharmarcist / Pharmarcist Assistant / Pharmarcist Mobile / Sale Admin · **Warehouse** = Outbound / Inbound / Inventory / Warehouse Manager / Packing · **Office** = IT Support / Accountant / Purchase / Procurement Manager / HR&Admin
- ปุ่มเดียว **✏️ แก้ไข** → modal (slide down เปิด/ปิด) แก้ **ชื่อ/แผนก/สิทธิ์** + **ปรับแต้ม** (ใส่ − เพื่อหัก, บันทึกประวัติ `transactions`); พนักงานรอผูกบัญชีแก้ "แต้มเริ่มต้น" ตรงๆ + **ลบพนักงาน**
- **🔄 เปลี่ยนอีเมล** (เฉพาะคนที่เข้าระบบแล้ว) — ปลดอีเมลออกแต่คงรหัส/ข้อมูล/แต้ม → ย้ายกลับเป็น `pendingEmployees/{รหัสเดิม}` แล้วลบ `employees/{อีเมลเก่า}`; พนักงานล็อกอิน Gmail ใหม่ + กรอกรหัสเดิม → ผูกอีเมลใหม่
- **♻️ รีเซ็ตแต้มทั้งระบบ** — ปุ่มสีแดง + modal ยืนยันต้องพิมพ์ `RESET` → ตั้ง `points: 0` ทุกคนใน `employees` + `pendingEmployees` **และลบ `transactions` ทั้งหมด** (เริ่มนับใหม่, `writeBatch` ครั้งละ 400) + บันทึก `auditLogs` (`action: reset_points`)
- ช่องค้นหา + หัวตาราง (`thead`) พื้นหลังขาว (inline เฉพาะหน้านี้)

### AdminRewards.jsx (จัดการรางวัล)
- เพิ่ม/แก้/ลบ รางวัล — ประเภท (ปกติ/พิเศษ), รูปจาก **URL** (รองรับแปลงลิงก์ Google Drive), ไม่จำกัดจำนวน, ต้องแนบหลักฐาน
- เรียงแยก 2 กลุ่ม (พิเศษ/ปกติ) เหมือนฝั่งมือถือ
- กด "แก้ไข" → เลื่อนขึ้นไปที่ฟอร์มอัตโนมัติ
- **การ์ด "สถานะการแลกของรางวัล"** — ปุ่ม **เปิด/ปิดการแลกทันที** (master switch, field `open`) บันทึกลง `settings/redeem` เลย; ปิดแล้วพนักงานแลกไม่ได้ทันทีไม่ว่าถึงเวลาหรือไม่
- **การ์ด "⏰ เวลาเปิดให้พนักงานแลกรางวัล"** — ตั้งเปิด/ปิดล็อกเวลา + เวลา (HH:MM) + เฉพาะวันที่ (เว้นว่าง=ทุกวัน) → บันทึกลง `settings/redeem`; ทั้งหน้าพนักงานและ Firestore Rules อ่านค่านี้

### AdminApprovals.jsx (อนุมัติของรางวัล)
- รายการที่พนักงานแลกเข้ามา (มี `rewardId`) — กรองตามสถานะ, แสดงวันที่/เวลา (`HH:mm น.`)
- ดูรูปหลักฐาน → **อนุมัติ** (มี confirm) หรือ **ปฏิเสธ** (คืนแต้ม + คืนสต็อกเฉพาะรางวัลที่จำกัดจำนวน + อัปเดตทั้ง `approval` และ `status` เป็น `ปฏิเสธ`)
- ทั้งอนุมัติและปฏิเสธทำงานใน `runTransaction` เช็คสถานะจริงว่าเป็น `รออนุมัติ` เท่านั้น + ล็อกปุ่มระหว่างบันทึก + บันทึก `auditLogs` ทุกครั้ง

### AdminAnnouncements.jsx (จัดการประกาศ)
- โพสต์/ลบประกาศ + แนบ **PDF หน้าเดียว** (เช็คด้วย pdf-lib → อัป Cloudinary)

### AdminHistory.jsx (ประวัติทั้งหมด)
- **จัดกลุ่มตามพนักงานแต่ละคน** (ไม่ใช่ลิสต์เรียงเวลารวมแล้ว) — เรียงชื่อ ก-ฮ (`localeCompare(…, 'th')`), รายการในกลุ่มยังเรียงล่าสุดก่อน; ตารางไม่มีคอลัมน์ "พนักงาน" แล้ว (ชื่ออยู่บนแถวหัวกลุ่ม)
- **แถวหัวกลุ่มคลิกเปิด/ปิดได้** (`expanded` = `Set` ของ key พนักงาน) — ค่าเริ่มต้น **ปิดทั้งหมด**, มีลูกศร `▶` หมุน 90° ตอนเปิด
- คอลัมน์สถานะอ่านจาก `t.approval` ก่อน (fallback `t.status` สำหรับรายการปรับแต้ม) — รายการ `ปฏิเสธ` แสดงป้ายสีแดง + ขีดฆ่าแต้ม + "คืนแต้มแล้ว" และ**ไม่นับ**รวมในยอด **⭐ แต้มที่ใช้ไป** และ **รวมสุทธิ**
- แถวหัวกลุ่มโชว์ 2 ยอด: **⭐ แต้มที่ใช้ไป** (เฉพาะ `rewardId || addedByAdmin` ที่ไม่ถูกปฏิเสธ — ตรงกับหน้า History ฝั่งพนักงาน) และ **รวมสุทธิ** (ทุกรายการที่ไม่ถูกปฏิเสธ)
- **แก้ไข** — รายการที่ `ปฏิเสธ` แล้วล็อกช่องแต้มไม่ให้แก้ไข (แก้ได้เฉพาะชื่อรายการ/รายละเอียด ไม่กระทบแต้มพนักงาน)
- **ลบ** — อ่านสถานะจริงใน `runTransaction` ก่อนลบ; หากเป็นรายการ `ปฏิเสธ` แล้วจะ**ลบเฉพาะประวัติโดยไม่คืนแต้ม/คืนสต็อกซ้ำ** และไม่บวกสต็อกคืนหากรางวัลเป็น `unlimited: true`
- ทุกการแก้/เพิ่ม/ลบ/อนุมัติ/ปฏิเสธบันทึกลง **auditLogs** (ปุ่ม "บันทึกการแก้ไข"); พาเนล log รองรับ `อนุมัติ` (เขียว), `ปฏิเสธ`/`ลบ`/`reset_points` (แดง)

### MobilePreview.jsx (พนักงาน (แสดงผล))
แสดงหน้าพนักงานในกรอบมือถือ (iframe + `?preview=employee` บังคับ layout/เมนูแบบพนักงาน)

---

## ข้อตกลง UI / สไตล์ (index.css)

- **ธีมสี Peach & Coral** — กำหนดที่ `:root` (`--bg`, `--primary`, `--primary-dark`, `--border` ฯลฯ) แก้ที่เดียวเปลี่ยนทั้งแอป
- **ฟอนต์**: Nunito (หลักฝั่งพนักงาน) + **Itim** (กล่องคำพูด, drawer พนักงาน, ข้อความน่ารัก) + **Sarabun** (หน้า admin) — import บรรทัดบนสุดของ index.css
  - **หน้า admin ใช้ Sarabun** — scope ที่ `.layout:not(.layout--mobile) .main` (รวมปุ่ม/ฟอร์ม/ตาราง) และ `.sidebar` + `.sidebar .speech-bubble`; ฝั่งพนักงาน (มี `.layout--mobile`) ยังเป็น Nunito/Itim
- **sidebar admin**: โลโก้ `iconadmin.png` (100×100) + speech bubble "Admin / ดูแลระบบ" (จัดกึ่งกลาง); **ไม่มีการ์ด avatar**; กว้าง `--sidebar-w: 320px`; ไอคอนเมนูทุกอันใช้ `iconplus.png` (ตัวแปร `MENU_ICON`); สีพื้นตอนเลือกเมนู = `.sidebar .nav-item.active { background: #FBEBE7 }` (เฉพาะ admin); avatar ในตารางจัดการพนักงานใช้ `star-profile.png`
- **`.speech-bubble`** — กล่องคำพูดพื้นขาว หางชี้ซ้าย ฟอนต์ Itim (ใช้ Dashboard/Announcements/History/Sidebar)
- **`.card`, `.btn-primary`, `.badge`, `.cost-pill`, `.stat-card`** — คลาส utility ใช้ร่วมทุกหน้า (แก้คลาส = กระทบทุกที่; อยากแยกใช้ inline style)
- **`forceMobile`** = ไม่ใช่ admin หรือ `?preview=employee` → บังคับ layout มือถือ
- **topbar กดทั้งแถบเพื่อเปิด drawer** (ไม่มีปุ่มแฮมเบอร์เกอร์แล้ว); พนักงานเห็นแบนเนอร์ `texttopbar.png`, admin เห็นไอคอน+ชื่อ
- ตัด tap-highlight สีฟ้าตอนแตะ + focus outline ออกแล้ว (`* { -webkit-tap-highlight-color: transparent }`)

### รูปภาพใน `public/` (อ้างด้วย path `/ชื่อไฟล์` — เปลี่ยนรูปทับชื่อเดิมได้โดยไม่ต้องแก้โค้ด + hard refresh)
`icon.png` (โลโก้หัว Dashboard/topbar admin), `texttopbar.png` (แบนเนอร์ topbar พนักงาน), `Home.png` / `Megaphone.png` (ไอคอน bottom nav), `iconsleep.png` (โลโก้ drawer), `iconmegaphone.png` (หัวหน้าประกาศ), `iconcheck.png` (หัวหน้าประวัติ), `star-profile.png`, `iconadmin.png` (โลโก้ sidebar admin), `iconmove.webp` (การ์ตูนเคลื่อนไหวหน้า login — สร้างจาก `iconmove.gif` ลบพื้นหลังด้วย flood fill จากขอบให้โปร่งใส), `loginmain.png` (รูปกดเข้าสู่ระบบหน้า login), `linkcard.png` (พื้นขั้นผูกบัญชี — ช่องรหัสซ้อนทับ), `logocheck.png` (ไอคอนประวัติใน bottom nav), `iconplus.png` (ไอคอนเมนู sidebar admin), `iconcry.png` (รูปใน popup "แต้มไม่พอ!"), `iconlol.png` (รูปใน popup "ไม่ทันจ้า! มีคนตัดหน้า"), `testtext.png` / `textreward.png` / `texthistory.png` (รูปข้อความในกล่องคำพูดหน้าหลัก/ประกาศ/ประวัติ), `pointchip.png` (พื้นชิปแต้มคงเหลือ — ตัวเลขซ้อนทับ)

### อนิเมชัน (index.css)
- **`.special-card`** — การ์ดรางวัลพิเศษ แสงกวาดขอบ (conic-gradient + `@property --angle`)
- **`.neon-glow`** — ชิปแต้มเรืองนีออนชมพูฟุ้ง (กระพริบ, box-shadow)
- **`.img-glow`** — แสงเรืองรอบ **รูปข้อความ** (PNG โปร่งใส) ด้วย `filter: drop-shadow` เรืองตามรูปทรงตัวอักษร (ใช้กับ speech bubble รูป mobile)
- **`.shine-sweep`** — แสงขาวกวาดผ่านการ์ด (การ์ด "แต้มที่ใช้ไป" + gradient เรเดียลทอง)
- **popup** — เปิด/ปิดมีอนิเมชัน ใช้รูปแบบ **closing-state** (หน่วง unmount ด้วย setTimeout ให้อนิเมชันเล่นจบ):
  - popup แต้มที่ได้รับ = jelly in / jelly out (`.modal-jelly` / `.modal-jelly-out`)
  - ยืนยันการแลก + แต้มไม่พอ = slide up in/out (`.modal-slideup` / `.modal-slideup-out`, ขอบหนา 4px, ฟอนต์ Itim ทั้งการ์ดรวมปุ่ม)
  - overlay จางเข้า/ออก (`.modal-overlay` / `.overlay-out`)
  - ฟอร์ม/โมดัลหน้า admin (เพิ่มประกาศ, เพิ่ม/แก้ไขพนักงาน) = **slide down** เข้า/ออก (`.slidedown-in` 0.5s / `.slidedown-out` 0.28s) + closing-state หน่วง 280ms
- **เปลี่ยนหน้า (route transition)** — `.page-enter` (Slide Left) ที่ wrapper ของ `<Outlet>` ใน Layout โดยใส่ `key={location.pathname}` ให้ remount เล่นอนิเมชันใหม่; `.main` ตั้ง `overflow-x: clip` กันเนื้อหาสไลด์ล้น
- **drawer (มือถือ)** — สไลด์ด้วย `transform: translateX()` (ไม่ใช่ `right`) + `will-change: transform` เพื่อให้ลื่นบน GPU ไม่ทำ reflow (กันกระตุกบนมือถืออ่อน)

### แจ้งเตือน / localStorage (ฝั่งพนักงาน)
- **Badge ประกาศใหม่** — ที่ไอคอน 📢 ใน bottom nav แสดงจำนวนประกาศที่ยังไม่อ่าน (เกิน 9 = "9+"); เคลียร์เมื่อเข้าหน้าประกาศ
- คีย์ localStorage (ต่อเครื่อง/เบราว์เซอร์):
  - `announcementsSeen_<email>` — id ประกาศที่อ่านแล้ว (คุม badge)
  - `approvedSeen_<email>` — รายการแลกที่แจ้งเตือน "อนุมัติแล้ว" ไปแล้ว (กัน popup เด้งซ้ำ)

---

## Firestore Rules (สรุป)
- `employees` — อ่านได้เฉพาะของตัวเอง(อีเมล)/admin; พนักงานสร้าง doc ตัวเองตอนผูกบัญชี (ดึง role/points จาก pending); พนักงานลดแต้มตัวเองได้เฉพาะตอนแลก **และต้องผ่าน `isRedeemOpen()`**; admin แก้/ลบได้ทุกเวลา
- `rewards` — อ่านได้ทุกคน(ล็อกอิน); admin สร้าง/ลบ; ลดสต็อกทีละ 1 ได้ตอนแลก **และต้องผ่าน `isRedeemOpen()`**
- `transactions` — อ่าน/สร้างได้ทุกคน(ล็อกอิน); แก้/ลบเฉพาะ admin
- `pendingEmployees` — อ่านได้(ล็อกอิน); admin สร้าง/แก้; ลบได้โดย admin หรือผู้ที่ผูกบัญชีด้วยรหัสนั้น
- `announcements` — อ่านได้ทุกคน; เขียนเฉพาะ admin
- `auditLogs` — admin อ่าน/สร้าง; แก้/ลบไม่ได้ (immutable)
- `settings` — อ่านได้ทุกคน(ล็อกอิน); เขียนเฉพาะ admin
- helper `isAdmin()` = doc `employees/{อีเมล}` มี role == 'admin'
- **`isRedeemOpen()`** — เปิดแลกตาม `settings/redeem`: ต้อง `open != false` (master switch) **และ** (ไม่ล็อกเวลา หรือ ผ่านวัน/เวลา) โดยอิง **เวลาเซิร์ฟเวอร์** (`request.time`, UTC → ไทย +7 ชั่วโมง, ไม่มี DST) ปลอมไม่ได้; ถ้าไม่มี doc = เปิดตลอด

---

## 🚨 Error ที่เคยเจอ (login Google บน iOS) — ไล่แก้ตามลำดับนี้

โจทย์เดียวกันแต่ error เปลี่ยนไปเรื่อยๆ ตามที่แก้ทีละชั้น ถ้าเจอซ้ำให้ไล่ตามนี้

### 1. `auth/missing-initial-state` — "Unable to process request due to missing initial state"
- **อาการ**: iOS กด login แล้วเด้งหน้าขาวขึ้นข้อความนี้ (URL ที่แสดง = ค่า `authDomain` ที่ client ใช้อยู่ ใช้ debug ได้)
- **สาเหตุ**: OAuth handshake ต้องใช้ `sessionStorage` — ถ้า `authDomain` เป็นคนละ origin กับเว็บ (เช่นเว็บอยู่ `anin-reward-point.web.app` แต่ `authDomain` เป็น `reward-point-2b56d.firebaseapp.com`) iOS Safari (ITP) จะพาร์ทิชัน storage ทิ้ง
- **แก้**: (ก) เปลี่ยนเป็น `signInWithRedirect` **และ** (ข) ตั้ง `REACT_APP_FIREBASE_AUTH_DOMAIN` = โดเมนเว็บจริง → **ต้องทำทั้งคู่** ทำอย่างเดียวไม่พอ

### 2. ยัง error เดิมหลังแก้แล้ว = **cache**
- **เช็คก่อนสรุป**: ถ้า URL ในหน้า error ยังเป็นโดเมนเก่า ทั้งที่ `grep` ในบันเดิลที่ deploy แล้วไม่เจอสตริงนั้นเลย → แปลว่า **เครื่องรันไฟล์เก่าค้าง** ไม่ใช่โค้ดผิด
- **แก้**: ตั้ง cache headers ใน `firebase.json` (ดูหัวข้อ Deploy) + ให้ผู้ใช้ล้าง cache หรือเปิดด้วย `?v=2`
- **บทเรียน**: ตรวจของจริงด้วย `curl` ก่อนเดา — เทียบ 3 อย่าง: index.html ชี้บันเดิลไหน / บันเดิลนั้นมีค่าอะไร / cache-control เป็นอะไร

### 3. `Error 400: redirect_uri_mismatch`
- **อาการ**: ไปถึงหน้า Google ได้แล้ว (แปลว่าข้อ 1-2 ผ่านแล้ว) แต่ Google ปฏิเสธ
- **สาเหตุ**: **Firebase Authorized domains กับ Google Cloud OAuth redirect URIs เป็นคนละที่กัน** โดเมน default ถูกลงทะเบียนอัตโนมัติ แต่ hosting site เสริมต้องเพิ่มเอง
- **แก้**: [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials?project=reward-point-2b56d) → OAuth 2.0 Client IDs → Web client → เพิ่ม
  - **Authorized redirect URIs** = `https://anin-reward-point.web.app/__/auth/handler` ← ตัวที่แก้ error
  - **Authorized JavaScript origins** = `https://anin-reward-point.web.app` (โดเมนล้วน)
  - ⚠️ อย่าลบของเดิม, รอ ~5 นาทีให้ Google propagate (อาจนานถึงหลักชั่วโมง — รอก่อน อย่าแก้ค่าซ้ำไปมา)
- **`Invalid Origin: URIs must not contain a path`** = ใส่ผิดช่อง — เอา URI ที่มี `/__/auth/handler` ไปใส่ในช่อง JavaScript origins (ซึ่งห้ามมี path) ต้องใส่ในช่อง redirect URIs

### เช็กลิสต์ไล่ปัญหา login (ทำได้เองด้วย CLI)
```bash
curl -s https://anin-reward-point.web.app/ | grep -o 'main\.[a-z0-9]*\.js'   # บันเดิลที่เสิร์ฟจริง
curl -s .../static/js/main.XXXX.js | grep -o 'authDomain:"[^"]*"'            # authDomain ที่ใช้จริง
curl -s https://anin-reward-point.web.app/__/auth/handler | head -c 200      # ต้องเป็น fireauth.oauthhelper ไม่ใช่ index.html
curl -s -o /dev/null -w "%{http_code}" https://reward-point-2b56d.web.app/   # มีสำเนาเก่าค้างที่ default site ไหม (404 = ไม่มี)
```
ส่วนที่ **ตรวจผ่าน CLI ไม่ได้** ต้องเปิด Console ดูเอง: Firebase Authorized domains, Google Cloud OAuth client
