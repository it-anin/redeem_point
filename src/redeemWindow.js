// ตรรกะล้วนของ "ล็อกเวลาเปิดแลก" (settings/redeem: enabled / hour / minute / dateY / dateM / dateD):
//   isOpenAt           — ณ เวลานั้นเปิดให้แลกไหม
//   nextChangeAt       — สถานะจะ "เปลี่ยน" อีกทีเมื่อไร (ไว้ตั้ง timer ให้ปุ่มเปลี่ยนพอดีเวลา แทนการเช็คเป็นรอบๆ)
//   getRedeemCountdown — สถานะเปิด/นับถอยหลัง (เริ่มนับเมื่อเหลือ ≤ 15 นาที ก่อนเวลาเปิด) + เฟสความเร่งด่วน
//   formatCountdown    — แปลงจำนวนวินาทีเป็น "MM:SS"
//   nextTickDelayMs    — ระยะรอ ms จนถึงจังหวะถัดไปที่สถานะหรือวินาทีบนปุ่มจะเปลี่ยน
//
// ต้องตรงกับ isRedeemOpen() ใน firestore.rules: ฝั่ง server ตัดสินด้วยเวลาไทย (UTC+7 คงที่ ไม่มี DST) ไม่ใช่เขตเวลาของเครื่อง
// จึงคำนวณจาก epoch + 7 ชั่วโมงแล้วอ่านเป็น UTC เสมอ (มือถือที่ตั้งเขตเวลาผิดก็ยังตรงกับ server)
// master switch (cfg.open) ไม่อยู่ในไฟล์นี้ — หน้าจออ่านแยกต่างหาก

const THAI_OFFSET_MS = 7 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const SECOND_MS = 1000

export const COUNTDOWN_WINDOW_MS = 15 * MINUTE_MS // เริ่มนับถอยหลังเมื่อเหลือเวลา ≤ 15 นาที
export const COUNTDOWN_SOON_SEC = 60              // เหลือ ≤ 1 นาที: เน้นโทนสีปุ่มให้ชัดขึ้น
export const COUNTDOWN_FINAL_SEC = 10             // เหลือ ≤ 10 วินาที: เต้นจังหวะเบาๆ

// "นาฬิกาผนังเวลาไทย" ของ epoch → อ่านด้วย getUTC*() เท่านั้น
const thaiWall = (ms) => new Date(ms + THAI_OFFSET_MS)

// เวลาเปิดนับจากเที่ยงคืนไทย (ms)
const openOffsetOf = (cfg) => ((cfg.hour || 0) * 60 + (cfg.minute || 0)) * MINUTE_MS

export function isOpenAt(cfg, nowMs = Date.now()) {
  if (!cfg?.enabled) return true // ไม่ล็อกเวลา = เปิดตามเวลาตลอด
  const t = thaiWall(nowMs)
  // ถ้ากำหนดวันเจาะจง → ต้องเป็นวันนั้น (เดือนใน Date เป็น 0-based จึง +1)
  if (cfg.dateY) {
    if (t.getUTCFullYear() !== cfg.dateY || t.getUTCMonth() + 1 !== cfg.dateM || t.getUTCDate() !== cfg.dateD) return false
  }
  return t.getUTCHours() * 60 + t.getUTCMinutes() >= (cfg.hour || 0) * 60 + (cfg.minute || 0)
}

// epoch ms ของจังหวะถัดไป (หลัง nowMs เท่านั้น) ที่ isOpenAt อาจเปลี่ยนค่า; null = ไม่เปลี่ยนอีกแล้ว
//   ล็อกรายวัน : ปิดตั้งแต่เที่ยงคืน → เปิดตอน hour:minute → ปิดอีกตอนสิ้นวัน (เที่ยงคืนไทย)
//   เจาะจงวัน  : ปิดจนถึง hour:minute ของวันนั้น → เปิดถึงสิ้นวันนั้น → ปิดตลอดไป
// (ล็อกรายวันที่ตั้ง 00:00 เปิดทั้งวัน — จังหวะเที่ยงคืนจึงไม่ได้เปลี่ยนค่า แต่ให้เช็คซ้ำได้ ไม่เสียหาย)
export function nextChangeAt(cfg, nowMs = Date.now()) {
  if (!cfg?.enabled) return null
  const t = nowMs + THAI_OFFSET_MS
  const dayStart = cfg.dateY
    ? Date.UTC(cfg.dateY, (cfg.dateM || 0) - 1, cfg.dateD || 0) // เที่ยงคืนไทยของวันที่ที่กำหนด
    : Math.floor(t / DAY_MS) * DAY_MS                            // เที่ยงคืนไทยของวันนี้
  const next = [dayStart + openOffsetOf(cfg), dayStart + DAY_MS].find((c) => c > t)
  return Number.isFinite(next) ? next - THAI_OFFSET_MS : null
}

// สถานะเปิด/นับถอยหลัง ณ nowMs:
//  • นับถอยหลังเฉพาะตอน "รอเปิดแลก" (!open และมีเวลาเปิดในอนาคต) เมื่อเหลือเวลา ≤ 15 นาที
//  • ปัดวินาทีขึ้นด้วย Math.ceil → แสดง 15:00..00:01 (ไม่ค้างที่ 00:00) แล้วถึง 0 เปลี่ยนเป็น open = true ทันที
export function getRedeemCountdown(cfg, nowMs = Date.now()) {
  const open = isOpenAt(cfg, nowMs)
  const nextChange = nextChangeAt(cfg, nowMs)
  const remainingMs = !open && nextChange != null ? nextChange - nowMs : null
  const inCountdown = remainingMs != null && remainingMs > 0 && remainingMs <= COUNTDOWN_WINDOW_MS
  const remainingSec = inCountdown ? Math.ceil(remainingMs / SECOND_MS) : null
  const phase = !inCountdown
    ? 'none'
    : remainingSec <= COUNTDOWN_FINAL_SEC
      ? 'final'
      : remainingSec <= COUNTDOWN_SOON_SEC
        ? 'soon'
        : 'counting'
  return { open, nextChange, remainingMs, inCountdown, remainingSec, phase }
}

// แปลงจำนวนวินาทีเป็น "MM:SS" (เช่น 900 → "15:00", 59 → "00:59", 1 → "00:01")
export function formatCountdown(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

// ระยะเวลา (ms) จนถึงจังหวะถัดไปที่สถานะหรือวินาทีบนปุ่มจะเปลี่ยน (คืน null ถ้าไม่ต้องตั้ง timer)
//  • นอกช่วง 15 นาที / ตอนเปิดอยู่: รอไม่เกิน maxWaitMs (30 วิ) หรือตื่นพอดีตอนเข้าช่วง 15 นาที / สิ้นวัน
//  • ในช่วงนับถอยหลัง (≤ 15 นาที): ตั้งเวลาให้ตื่นพอดีขอบวินาทีที่เลข Math.ceil(remaining/1000) จะลดลง (หรือเปิดพอดี ms)
export function nextTickDelayMs(cfg, nowMs = Date.now(), maxWaitMs = 30000) {
  const open = isOpenAt(cfg, nowMs)
  const next = nextChangeAt(cfg, nowMs)
  if (next == null) return null
  const remaining = next - nowMs
  if (open) return Math.min(remaining, maxWaitMs)
  if (remaining > COUNTDOWN_WINDOW_MS) {
    return Math.min(remaining - COUNTDOWN_WINDOW_MS, maxWaitMs)
  }
  const rem = remaining % SECOND_MS
  return Math.min(rem === 0 ? SECOND_MS : rem, maxWaitMs)
}
