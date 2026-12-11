// เตรียมรูปก่อนส่งให้ OCR: ถอดรหัสรูป (เคารพ EXIF หมุน) → ย่อให้ไม่เกินงบพิกเซล → PNG
// แยกจาก receiptOcr.js เพราะเป็นงานฝั่งเบราว์เซอร์ (canvas) ล้วนๆ — ส่วนคำนวณขนาด (fitWithin) เป็นฟังก์ชันล้วน ทดสอบด้วยตาราง
// ส่วนที่แตะ DOM จริง (createImageBitmap / canvas) ทดสอบในเบราว์เซอร์จริง ไม่ใช่ Jest (jsdom ไม่มี canvas)

// งบพิกเซลของรูปที่ส่งให้ OCR — OCR ช้าลงตามจำนวนพิกเซล และมือถืออ่อนกว่าเครื่องทดสอบหลายเท่า
//   • 3 ล้านพิกเซล ≈ ภาพแคปจอมือถือส่วนใหญ่ (1080×2400 = 2.6 ล้าน) ไม่ต้องย่อ ตัวหนังสือคมเท่าต้นฉบับ
//   • ภาพถ่าย 12 ล้านพิกเซล (4000×3000) ถูกย่อเหลือ 2000×1500 — ตัวอักษรใบเสร็จยังสูงเกิน 20px
//   • ใช้ "จำนวนพิกเซลรวม" ไม่ใช่ "ด้านยาวสุด" เพราะแคปจอใบเสร็จยาวๆ (1080×6000) ถ้าจำกัดด้านยาว 2000 ตัวหนังสือจะเล็กเกินอ่าน
// ⚠️ ค่าเหล่านี้ยังเป็นการประเมิน — ปรับได้หลังวัดเวลาบนมือถือจริงจากหน้า /admin/ocr-test
export const MAX_PIXELS = 3_000_000
export const MAX_SIDE = 4096 // กัน canvas ใหญ่เกินที่มือถือรับได้ (รูปแถบบางยาวมาก)

export class ImageDecodeError extends Error {
  constructor(message, cause) {
    super(message)
    this.name = 'ImageDecodeError'
    this.cause = cause
  }
}

// ขนาดใหม่ที่ไม่เกินงบ — ไม่ขยายรูปเล็ก, รักษาสัดส่วน, ปัดลงเสมอ (ไม่มีทางเกินงบเพราะปัดเศษ), อย่างน้อย 1px
export function fitWithin(width, height, { maxPixels = MAX_PIXELS, maxSide = MAX_SIDE } = {}) {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) throw new ImageDecodeError('ขนาดรูปไม่ถูกต้อง')
  const scale = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / (w * h)))
  return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)), scale }
}

// env = ส่วนที่แตะเบราว์เซอร์ (ฉีดของปลอมได้ตอนเทสต์):
//   decode(file) → { image, width, height, release? } · createCanvas(w, h) · toBlob(canvas) → Promise<Blob> · releaseCanvas?(canvas)
// คืน { blob, width, height, sourceWidth, sourceHeight } — blob เป็น PNG ที่ย่อแล้ว (ไฟล์ต้นฉบับไม่ถูกแตะ ที่อัปโหลดคือต้นฉบับ)
export async function prepareImage(file, env = browserImageEnv()) {
  let source
  try {
    source = await env.decode(file)
  } catch (cause) {
    throw new ImageDecodeError('เปิดไฟล์รูปไม่ได้', cause)
  }
  let canvas = null
  try {
    const { width, height } = fitWithin(source.width, source.height)
    canvas = env.createCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d ใช้ไม่ได้')
    ctx.fillStyle = '#ffffff' // พื้นขาวรองก่อน — PNG แคปจอที่โปร่งใสจะไม่กลายเป็นพื้นดำจน OCR อ่านไม่ออก
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(source.image, 0, 0, width, height)
    const blob = await env.toBlob(canvas)
    return { blob, width, height, sourceWidth: source.width, sourceHeight: source.height }
  } finally {
    try {
      if (source.release) source.release()
    } catch {
      /* ปล่อยหน่วยความจำไม่สำเร็จ — ไม่กระทบผลตรวจ */
    }
    if (canvas && env.releaseCanvas) env.releaseCanvas(canvas)
  }
}

// ── ส่วนที่แตะเบราว์เซอร์จริง ─────────────────────────────────────────────────────────

function decodeWithImgElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () =>
      resolve({ image: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) })
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('img decode failed'))
    }
    img.src = url
  })
}

export function browserImageEnv() {
  return {
    async decode(file) {
      if (typeof createImageBitmap === 'function') {
        try {
          // 'from-image' = หมุนตาม EXIF (ภาพถ่ายจากกล้องมือถือมักเก็บเป็นแนวนอนแล้วใส่แฟลกให้หมุน — ถ้าไม่หมุน ตัวหนังสือจะตะแคงจน OCR อ่านไม่ได้)
          const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
          return { image: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close && bmp.close() }
        } catch {
          /* เบราว์เซอร์รุ่นเก่าไม่รู้จักตัวเลือก/ถอดรหัสไม่ได้ → ลองทาง <img> ต่อ (ซึ่งหมุนตาม EXIF เองอยู่แล้ว) */
        }
      }
      return decodeWithImgElement(file)
    },
    createCanvas(width, height) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      return canvas
    },
    toBlob(canvas) {
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png')
      })
    },
    // iOS Safari ไม่คืนหน่วยความจำ canvas จนกว่าจะหดเป็น 0
    releaseCanvas(canvas) {
      canvas.width = 0
      canvas.height = 0
    },
  }
}
