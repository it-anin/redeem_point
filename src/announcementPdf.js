// ตรรกะล้วนของประกาศที่แนบ PDF (รองรับหลายหน้า) — ไม่แตะ Firebase / Cloudinary / DOM
// ใช้ร่วมกันสองฝั่ง: หน้าแอดมิน (ตรวจไฟล์ก่อนอัป) และหน้าพนักงาน (วาดทีละหน้า)

// เพดานต่อไฟล์ — เปลี่ยนค่าตรงนี้ที่เดียว หน้าแอดมิน (ข้อความบนฟอร์ม + ข้อความ error) จะตามไปด้วย
export const MAX_PDF_MB = 10
export const MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024
export const MAX_PDF_PAGES = 30

// คืนข้อความ error ถ้าไฟล์ใหญ่เกินเพดาน, คืน null ถ้าผ่าน
export function pdfSizeError(sizeBytes) {
  if (sizeBytes <= MAX_PDF_BYTES) return null
  const mb = Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 // ปัดเป็นทศนิยม 1 ตำแหน่ง
  return `ไฟล์ใหญ่เกินไป (สูงสุด ${MAX_PDF_MB} MB ไฟล์นี้ ${mb} MB)`
}

// คืนข้อความ error ถ้าจำนวนหน้าไม่อยู่ในช่วง 1 ถึง MAX_PDF_PAGES, คืน null ถ้าผ่าน
export function pdfPageCountError(pages) {
  if (pages < 1) return 'ไฟล์นี้ไม่มีหน้าให้แสดง'
  if (pages > MAX_PDF_PAGES) return `รองรับสูงสุด ${MAX_PDF_PAGES} หน้าต่อไฟล์ (ไฟล์นี้มี ${pages} หน้า)`
  return null
}

// จำนวนหน้าที่ต้องวาดของประกาศ — ประกาศเก่าที่ยังไม่มี pageCount ถือว่าเป็น PDF หน้าเดียว
export function pageCountOf(announcement) {
  const n = announcement?.pageCount
  return Number.isInteger(n) && n >= 1 ? n : 1
}

// URL รูปของหน้าที่ pageNo (นับจาก 1) จาก URL ของ PDF บน Cloudinary
// pg_N = เลือกหน้า N · w_1200 = กว้าง 1200px · q_auto = คุณภาพอัตโนมัติ · เปลี่ยนนามสกุลเป็น .jpg
export function pageImageUrl(pdfUrl, pageNo) {
  return pdfUrl
    .replace('/upload/', `/upload/pg_${pageNo},w_1200,q_auto/`)
    .replace(/\.pdf$/i, '.jpg')
}
