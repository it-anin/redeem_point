# ไฟล์ OCR ที่ฝังไว้กับเว็บ (ตัวตรวจใบเสร็จรางวัลค่าอาหาร)

ตัวอ่านตัวหนังสือจากรูป (Tesseract.js) ทำงานใน **มือถือของพนักงานเอง** — ไม่ส่งรูปไปบริการภายนอก ไม่มีคีย์ ไม่มีโควตา
ไฟล์ในโฟลเดอร์นี้ถูกเสิร์ฟจากเว็บของเราเอง (`/static/ocr/tesseract-7.0.0/…`) **ไม่ดึงจาก CDN** เพราะ:

- ไม่พึ่งเว็บอื่น (CDN ล่ม/ถูกบล็อกในเครือข่ายบริษัท = ตัวตรวจพังทั้งบริษัท)
- `firebase.json` ตั้ง `/static/**` เป็น `Cache-Control: public, max-age=31536000, immutable` → โหลดครั้งแรกครั้งเดียว (~7.9 MB) ครั้งต่อไปมาจากแคชของเบราว์เซอร์

| ไฟล์ | ที่มา | เวอร์ชัน | ไลเซนส์ | ขนาด |
|------|-------|----------|---------|------|
| `worker.min.js` | `node_modules/tesseract.js/dist/worker.min.js` | tesseract.js 7.0.0 | Apache-2.0 | ~0.11 MB |
| `tesseract-core-simd-lstm.wasm.js` | `node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js` | tesseract.js-core 7.0.0 | Apache-2.0 | ~3.9 MB |
| `tha.traineddata.gz` | `@tesseract.js-data/tha` → `4.0.0_best_int/` | ข้อมูลภาษาไทย (tessdata_best, int) | Apache-2.0 (tessdata) | ~0.9 MB |
| `eng.traineddata.gz` | `@tesseract.js-data/eng` → `4.0.0_best_int/` | ข้อมูลภาษาอังกฤษ (tessdata_best, int) | Apache-2.0 (tessdata) | ~3.0 MB |

`SHA256SUMS` = ลายนิ้วมือของไฟล์ทั้งสี่ — เทสต์ `src/receiptOcrAssets.test.js` ตรวจว่าไฟล์ครบและไม่เพี้ยน

## ทำไมมีแค่แกน "SIMD" แกนเดียว

ทดลองกับรูปสังเคราะห์ 22 รูปในเบราว์เซอร์จริง: แกนธรรมดาช้ากว่าแกน SIMD ประมาณ 3.3 เท่า (41.9 วิ เทียบ 12.7 วิ) ส่วนแกน relaxed-SIMD ไม่ได้เร็วกว่า
เครื่องที่ไม่รองรับ WebAssembly SIMD (มือถือเก่ามาก เช่น iOS ก่อน 16.4) จึง **ไม่โหลดอะไรเลย** และปล่อยผ่านให้แอดมินดูรูปตอนอนุมัติ (สถานะ ง.)
ตัวห่อ `src/receiptOcr.js` ตรวจ SIMD ก่อนโหลดเสมอ

## ทำไมต้อง `tha` + `eng` คู่กัน

ใช้ `tha` อย่างเดียวจะอ่านป้ายภาษาอังกฤษ ("Grand Total") เป็นขยะภาษาไทย — ใบเสร็จร้านสะดวกซื้อ/สลิปธนาคารมีทั้งสองภาษา

## ⚠️ ห้ามแก้ไฟล์ในโฟลเดอร์นี้ด้วยมือ / ห้ามให้ git แปลงปลายบรรทัด

`/.gitattributes` ตั้งให้ไฟล์ในนี้ไม่ถูกแปลงปลายบรรทัด (Windows `core.autocrlf` จะทำให้ไฟล์ `.wasm.js` เพี้ยน)
ถ้าเทสต์ SHA-256 ไม่ผ่านหลัง clone บน Windows → ตรวจว่า `git config core.autocrlf` และไฟล์ `.gitattributes` ยังอยู่

## อัปเดตเวอร์ชัน (ทำเมื่อจำเป็นเท่านั้น)

ไฟล์เสิร์ฟแบบ `immutable` 1 ปี → **แก้ไฟล์เดิมแล้ว deploy ทับ ผู้ใช้เก่าจะไม่ได้ไฟล์ใหม่** ต้องเปลี่ยนชื่อโฟลเดอร์ทุกครั้ง:

1. `npm install tesseract.js@<เวอร์ชันใหม่>` (ดึง `tesseract.js-core` ตามมาให้)
2. สร้างโฟลเดอร์ใหม่ `public/static/ocr/tesseract-<เวอร์ชัน>/` แล้วคัดลอกไฟล์สี่ไฟล์จากตารางด้านบน
   (ข้อมูลภาษาอยู่ในแพ็กเกจ `@tesseract.js-data/tha` และ `@tesseract.js-data/eng` — `npm install --no-save` ชั่วคราวแล้วคัดลอกเฉพาะ `4.0.0_best_int/*.traineddata.gz`)
3. สร้าง `SHA256SUMS` ใหม่: `sha256sum worker.min.js tesseract-core-simd-lstm.wasm.js tha.traineddata.gz eng.traineddata.gz > SHA256SUMS`
4. แก้ `OCR_ASSET_VERSION` ใน `src/receiptOcr.js` ให้ตรงชื่อโฟลเดอร์ใหม่ (เทสต์จะฟ้องถ้าไม่ตรง)
5. ทดลองด้วยหน้า `/admin/ocr-test` บนมือถือจริง ก่อนปล่อย; ลบโฟลเดอร์เวอร์ชันเก่าออกเมื่อมั่นใจ
