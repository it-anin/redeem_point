// ตรรกะล้วนของ "การตรวจหลักฐานรางวัลค่าอาหาร": ข้อความที่ OCR อ่านได้จากรูป → ผลตรวจ
// ไม่แตะเบราว์เซอร์ / Firebase / OCR (ตัวอ่านรูปอยู่ที่ receiptOcr.js) → ทดสอบได้ด้วยตารางข้อความล้วน
//
// ผ่าน = อ่าน "ยอดสุทธิที่จ่ายจริง" จากบรรทัดสรุปยอดของเอกสารจ่ายเงินได้ และไม่ต่ำกว่าเกณฑ์ (เท่ากับเกณฑ์ผ่าน)
//
// ⚠️ ไม่รับรองว่าเป็น "ค่าอาหาร" จริง — ใบเสร็จน้ำมัน/ร้านยาที่ยอดถึงเกณฑ์ก็ผ่าน แอดมินตัดสินตอนอนุมัติ (ดู CONTEXT.md)
// ⚠️ เป็นด่านฝั่งผู้ใช้ ข้ามได้ — กัน "พลาด/รูปมั่ว" ไม่ใช่กันคนตั้งใจเลี่ยง (ดู docs/adr/0001)
//
// หลักการเมื่อ "ไม่แน่ใจ": หละหลวมฝั่งผ่าน (แบบเดียวกับ deviceCheck.js) เพราะบล็อกใบเสร็จจริงผิดพลาด
// แย่กว่าปล่อยรูปกำกวมไปให้แอดมินดูตอนอนุมัติ → บล็อกว่า "ยอดต่ำกว่าเกณฑ์" เฉพาะตอนอ่านยอดจากป้ายสรุปยอดได้ชัดเท่านั้น
//
// ที่มาของกฎเหล่านี้: ลองรัน Tesseract.js (ไทย+อังกฤษ) กับใบเสร็จ/สลิป/แคปออเดอร์สังเคราะห์ แล้วสังเกตความเพี้ยนที่เจอจริง
//   • สระอำ "ำ" ถูกอ่านเป็น "ํา" (นิคหิต + สระอา) ทุกครั้ง  → ต้อง normalize ก่อนจับคำ
//   • ตัวเลขไทย (๐-๙) ปนมา  • ช่องว่างแทรกกลางคำ  • ยอดอยู่คนละบรรทัดกับป้าย (สลิปบางธนาคาร)
//   • สัญลักษณ์ ฿ ถูกอ่านเป็น "8" หรือ "B" (เช่น ฿200 → "8200", -฿40 → "-B40") — แก้เฉพาะเมื่อทั้งเอกสารเป็นสไตล์ ฿

export const DEFAULT_MIN_AMOUNT = 200

// สถานะผลตรวจ — OK/LOW/NOT_DOC/UNREADABLE ตัดสินที่ไฟล์นี้; SKIPPED/LOAD_FAILED ตัดสินที่ receiptOcr.js (ตัวอ่านรูปทำงานไม่ได้)
export const CHECK = Object.freeze({
  OK: 'ok', //                    ผ่าน
  LOW: 'low', //                  ก. อ่านยอดได้ แต่ต่ำกว่าเกณฑ์
  NOT_DOC: 'notDoc', //           ข. ไม่ใช่เอกสารจ่ายเงิน (รูปอาหาร เมนู ป้ายร้าน รูปคน หรือไม่มีข้อความ) — หรือ reason 'undecodable' = ไฟล์เปิดเป็นรูปไม่ได้
  UNREADABLE: 'unreadable', //    ค. อ่านยอดรวมไม่ได้ (มืด เบลอ เอียง ตัดขอบ ยอดไม่ชัด)
  SKIPPED: 'skipped', //          ง. เครื่องรันตัวตรวจไม่ได้/เกินเวลา → ปล่อยผ่าน (สถานะนี้ไม่ได้บอกอะไรเกี่ยวกับรูป)
  LOAD_FAILED: 'loadFailed', //   โหลดตัวตรวจไม่สำเร็จ → ให้ลองใหม่
})

// กดยืนยันการแลกได้หรือไม่ — ผ่าน หรือ ง (ปล่อยผ่านให้แอดมินดูรูป)
export const isPassing = (status) => status === CHECK.OK || status === CHECK.SKIPPED

const MAX_SATANG = 100_000_000 // 1,000,000 บาท — เกินนี้ถือว่า OCR อ่านเลขเพี้ยน (ไม่ใช่ยอดอาหาร)
const LOW_CONFIDENCE = 60 //      ความมั่นใจเฉลี่ยของ Tesseract (0-100) ต่ำกว่านี้ = ภาพไม่ชัดจนอ่านเป็นขยะ
const MIN_TEXT_CHARS = 6 //       ตัวอักษร/ตัวเลขน้อยกว่านี้ = แทบไม่มีข้อความในรูป

// ── 1) normalize ข้อความที่ OCR อ่านมา ────────────────────────────────────────────────

export function normalizeOcrText(raw) {
  return String(raw ?? '')
    .replace(/[​-‍﻿]/g, '')
    .replace(/ํา/g, 'ำ') // "ํา" (นิคหิต+สระอา) → "ำ" (สระอำ)
    .replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50)) // เลขไทย → เลขอารบิก
    .replace(/\r\n?/g, '\n')
    .replace(/[\t   ]+/g, ' ')
}

// ตัดช่องว่างทุกชนิด + ตัวพิมพ์เล็ก → จับคำป้ายได้แม้ OCR แทรกช่องว่างกลางคำ ("ยอด สุทธิ")
const squash = (s) => s.replace(/\s+/g, '').toLowerCase()

// ── 2) ป้าย (label) ───────────────────────────────────────────────────────────────

// ป้ายบอกว่า "ตัวเลขในบรรทัดนี้คือยอดรวม" — ตัวเลขยิ่ง "ต่ำ" ยิ่งเป็นยอดสุดท้ายที่จ่ายจริง
//   ระดับ 1 = ยอดสุทธิ/ยอดที่จ่ายจริง · ระดับ 2 = ยอดรวมทั่วไป
//   ระดับ 3 = ป้ายกว้าง ("รวม", "จำนวน", "amount") — ใช้เมื่อตัวเลขอยู่ในรูปแบบเงินจริง (มีทศนิยม/คำว่าบาท) เท่านั้น
// (export ไว้ให้เทสต์วนตรวจ "ทุกป้าย" — เพิ่ม/แก้ป้ายแล้วลืมเทสต์ไม่ได้)
export const TOTAL_LABELS = [
  ['ยอดรวมสุทธิ', 1], ['ยอดสุทธิ', 1], ['รวมสุทธิ', 1], ['ราคาสุทธิ', 1], ['ยอดเงินสุทธิ', 1],
  ['ยอดชำระ', 1], ['ยอดที่ต้องชำระ', 1], ['ชำระทั้งสิ้น', 1],
  ['รวมทั้งสิ้น', 1], ['รวมเงินทั้งสิ้น', 1], ['รวมทั้งหมด', 1], ['รวมราคาทั้งสิ้น', 1], ['ราคารวมทั้งสิ้น', 1],
  // สลิปโอนเงิน/แคปแอปธนาคาร: "จำนวนเงิน" = ยอดที่โอน (ค่าธรรมเนียมอยู่อีกบรรทัด และถูกกันออกด้านล่าง)
  ['จำนวนเงินรวม', 1], ['จำนวนเงินสุทธิ', 1], ['จำนวนเงิน', 1], ['ยอดโอน', 1], ['ยอดเงินโอน', 1],
  ['grandtotal', 1], ['nettotal', 1], ['netamount', 1], ['totalamount', 1], ['amountdue', 1],
  ['balancedue', 1], ['totalpayable', 1], ['amountpayable', 1], ['totaldue', 1],
  ['ยอดรวม', 2], ['ราคารวม', 2], ['รวมเงิน', 2], ['total', 2],
  ['รวม', 3], ['จำนวน', 3], ['amount', 3],
]

// ป้ายที่ "ไม่ใช่ยอดรวม" — บรรทัดที่ขึ้นต้นด้วยป้ายเหล่านี้ห้ามเอาตัวเลขมาเป็นยอด (เงินสดที่ยื่น เงินทอน VAT ค่าส่ง ส่วนลด ฯลฯ)
// ("ก่อน VAT" / "ก่อนภาษี" ไม่ต้องมีป้ายแยก — ถูกกันด้วย vat / ภาษี อยู่แล้ว)
export const EXCLUDE_LABELS = [
  'เงินสด', 'เงินทอน', 'ทอนเงิน', 'รับเงิน', 'เงินรับ', 'รับมา', 'cash', 'change', 'tendered',
  'vat', 'tax', 'ภาษี',
  'ค่าธรรมเนียม', 'ค่าบริการ', 'service', 'ค่าส่ง', 'ค่าจัดส่ง', 'ค่าขนส่ง', 'delivery', 'ค่าแพ็ค',
  'ส่วนลด', 'discount', 'คูปอง', 'coupon', 'แต้ม', 'tip', 'ทิป',
  'subtotal', 'ราคาอาหาร', 'ค่าอาหาร', 'ยอดก่อน', 'คงเหลือ', 'balance',
]

const LABELS = [
  ...TOTAL_LABELS.map(([t, tier]) => ({ t, kind: 'total', tier })),
  ...EXCLUDE_LABELS.map((t) => ({ t, kind: 'exclude', tier: 0 })),
]

// ป้ายแรกสุดในบรรทัด (ตำแหน่งเร็วสุดชนะ; เสมอกันเอาคำที่ยาวกว่า) — "VAT 7% (รวมในราคา) 15.44" ขึ้นต้นด้วย vat → ไม่ใช่ยอดรวม
function firstLabel(sq) {
  let best = null
  for (const lb of LABELS) {
    const i = sq.indexOf(lb.t)
    if (i < 0) continue
    if (!best || i < best.i || (i === best.i && lb.t.length > best.t.length)) best = { ...lb, i }
  }
  return best
}

// คำที่บอกว่า "หน้าตาเป็นเอกสารจ่ายเงิน" (ใช้แยก ข. ไม่ใช่เอกสาร / ค. เป็นเอกสารแต่อ่านยอดไม่ได้ เท่านั้น — ไม่ใช่เงื่อนไขผ่าน)
// (นอกจากคำเหล่านี้ ป้ายยอดรวมระดับ 1-2 ก็นับว่าเป็นเอกสารจ่ายเงินด้วย — "subtotal" จึงไม่ต้องใส่ เพราะมี "total" อยู่ในตัวมันแล้ว)
// export ไว้ให้เทสต์วนตรวจทุกคำ
export const DOC_WORDS = [
  'ใบเสร็จ', 'ใบกำกับภาษี', 'receipt', 'invoice', 'โอนเงิน', 'โอนสำเร็จ', 'รายการสำเร็จ', 'ชำระเงิน',
  'รหัสอ้างอิง', 'เลขที่รายการ', 'เลขที่อ้างอิง', 'promptpay', 'พร้อมเพย์', 'คำสั่งซื้อ', 'ออเดอร์', 'order',
  'เงินสด', 'เงินทอน', 'vat', 'ค่าธรรมเนียม', 'ค่าจัดส่ง',
]

function looksLikePaymentDoc(lines) {
  return lines.some((line) => {
    const sq = squash(line)
    return DOC_WORDS.some((w) => sq.includes(w)) || TOTAL_LABELS.some(([t, tier]) => tier <= 2 && sq.includes(t))
  })
}

// ── 3) ตัวเลขเงิน ────────────────────────────────────────────────────────────────

const LEAD_PUNCT = /^[()[\]{}|:;=*_"'“”‘’`~<>.,]+/
const TRAIL_PUNCT = /[()[\]{}|:;=*_"'“”‘’`~<>.,]+$/
const stripEdges = (t) => t.replace(LEAD_PUNCT, '').replace(TRAIL_PUNCT, '')

// ตัวอักษรที่ OCR มักอ่านสลับกับตัวเลข — แก้เฉพาะ "โทเค็นที่เป็นตัวเลขล้วนปนตัวสลับ" เช่น "2OO.OO" → "200.00"
function fixDigitLookalikes(t) {
  if (!/\d/.test(t) || !/^[0-9OoIl|,.]+$/.test(t)) return t
  return t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
}

// โทเค็นเดียว → { satang, hasDecimals, hasSymbol } หรือ null ถ้าไม่ใช่ตัวเลขเงิน (หรือเป็นยอดลบ เช่นส่วนลด)
//   bahtStyle = ทั้งเอกสารเป็นสไตล์ ฿ → ตัด "8" นำหน้าได้ด้วย (OCR อ่าน ฿ เป็น 8)
function parseMoneyToken(raw, bahtStyle) {
  let t = stripEdges(raw)
  if (!t) return null
  if (/^[-−–]/.test(t)) return null // ติดลบ = ส่วนลด ไม่ใช่ยอดรวม
  let hasSymbol = false
  const tail = t.match(/(บาท|baht|thb|฿)$/i)
  if (tail) {
    hasSymbol = true
    t = t.slice(0, -tail[0].length)
  }
  const head = bahtStyle ? /^[฿Bbßธ8](?=\d)/ : /^[฿Bbßธ](?=\d)/
  if (head.test(t)) {
    hasSymbol = true
    t = t.slice(1)
  }
  t = fixDigitLookalikes(t)
  const m = t.match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d{1,2}))?$/)
  if (!m) return null
  const intDigits = m[1].replace(/,/g, '')
  const hasDecimals = m[2] !== undefined
  if (intDigits.length > 7) return null //                      เลขยาวเกิน = รหัส/เลขผู้เสียภาษี ไม่ใช่ยอด
  if (!hasDecimals && !hasSymbol && intDigits.length < 2) return null // เลขหลักเดียวลอยๆ = จำนวนชิ้น/ลำดับ ไม่ใช่ยอด
  const satang = Number(intDigits) * 100 + Number((m[2] || '').padEnd(2, '0'))
  return { satang, hasDecimals, hasSymbol }
}

// เอกสารสไตล์ ฿ ("฿65 ฿75 ฿215 …" ที่ OCR อ่านเป็น "865 875 8215 …"): ตัวเลขเงินเกือบทุกตัวขึ้นต้นด้วย 8/B
// ใบเสร็จทั่วไปมีตัวเลขขึ้นต้น 8 แค่บางตัว จึงไม่เข้าเงื่อนไข (ต้อง ≥ 4 ตัว และ ≥ 80%)
function detectBahtStyle(lines) {
  let n = 0
  let k = 0
  for (const line of lines) {
    for (const tok of line.split(/\s+/)) {
      const t = stripEdges(tok).replace(/^[-−–]/, '')
      if (!/^[฿Bbßธ8]?\d[\d,]*(?:\.\d{1,2})?$/.test(t) || t.replace(/\D/g, '').length < 2) continue
      n += 1
      if (/^[฿Bbßธ8]/.test(t)) k += 1
    }
  }
  return n >= 4 && k / n >= 0.8
}

const CURRENCY_WORD = /^(บาท|baht|thb|bht|฿)$/i

// ตัวเลขเงินตัวสุดท้ายในบรรทัด (ยอดอยู่ท้ายบรรทัดเสมอ: "รวมทั้งสิ้น (6 รายการ) 236.00") — ให้ตัวที่เป็นรูปแบบเงินจริงก่อน
function lastAmount(line, bahtStyle) {
  // "250 . 00" / "250. 00" → "250.00" (OCR แทรกช่องว่างรอบจุดทศนิยม)
  const fixed = line.replace(/(\d)\s*([.,])\s*(\d{2})(?!\d)/g, '$1$2$3')
  const toks = fixed.split(/\s+/)
  const parsed = []
  toks.forEach((tok, i) => {
    const amt = parseMoneyToken(tok, bahtStyle)
    if (!amt) return
    // "230 บาท" / "฿ 230" — คำว่าบาทแยกเป็นอีกโทเค็น ก็นับว่าเป็นรูปแบบเงิน
    if (CURRENCY_WORD.test(stripEdges(toks[i + 1] || '')) || CURRENCY_WORD.test(stripEdges(toks[i - 1] || ''))) amt.hasSymbol = true
    parsed.push(amt)
  })
  const rich = parsed.filter((a) => a.hasDecimals || a.hasSymbol)
  return rich.length ? rich[rich.length - 1] : parsed[parsed.length - 1] || null
}

// บรรทัดที่มีแต่ป้าย (เช่น "จำนวน:") → ยอดอยู่บรรทัดถัดไป (สลิปบางธนาคาร) ; บรรทัดหัวตารางที่มีคำอื่นเยอะ ไม่เข้าข่าย
function isLabelOnly(sq, label) {
  const rest = sq.replace(label.t, '').replace(/[:：().\-–_=*฿]|บาท|baht|thb|bht/g, '')
  return rest.length <= 2
}

function lookAhead(infos, index, bahtStyle) {
  let seen = 0
  for (let j = index + 1; j < infos.length && seen < 2; j += 1) {
    seen += 1
    if (infos[j].label) return null // ไปเจอป้ายอื่นแล้ว (เช่น "ค่าธรรมเนียม") → ไม่ยืมตัวเลขข้ามป้าย
    const amt = lastAmount(infos[j].line, bahtStyle)
    if (amt) return amt
  }
  return null
}

// เลือกบรรทัดสรุปยอด: ระดับป้ายต่ำสุด (สุทธิสุด) ก่อน; ระดับเดียวกันเอาบรรทัดท้ายสุด (ยอดสุทธิอยู่ท้ายใบเสร็จ)
function pickTotal(lines, bahtStyle) {
  const infos = lines.map((line) => {
    const sq = squash(line)
    return { line, sq, label: firstLabel(sq) }
  })
  const candidates = []
  infos.forEach((info, index) => {
    const label = info.label
    if (!label || label.kind !== 'total') return
    let amt = lastAmount(info.line, bahtStyle)
    if (!amt && isLabelOnly(info.sq, label)) amt = lookAhead(infos, index, bahtStyle)
    if (!amt) return
    if (label.tier === 3 && !(amt.hasDecimals || amt.hasSymbol)) return // ป้ายกว้างต้องมีรูปแบบเงินจริง กัน "รวม 3 รายการ"
    candidates.push({ tier: label.tier, index, satang: amt.satang, label: label.t })
  })
  candidates.sort((a, b) => a.tier - b.tier || b.index - a.index)
  return candidates[0] || null
}

// ── 4) ตัดสิน ─────────────────────────────────────────────────────────────────────

// ค่าเกณฑ์ที่ "เป็นตัวเลขจริง" (เลข หรือสตริงตัวเลขจากช่องกรอก) → จำนวน; ไม่งั้น NaN
// ⚠️ ห้ามใช้ Number(value) ตรงๆ: Number(null) / Number('') / Number(false) / Number([]) ได้ 0 (และ true → 1, [5] → 5)
//    ค่าที่หายไปจะกลายเป็นเกณฑ์ 0 = ผ่านทุกใบเสร็จแบบเงียบๆ — "ไม่มีค่า" ต้องถอยไปค่าเริ่มต้น 200 (ทิศที่ถูกของการล้มเหลว)
export function parseMinAmount(value) {
  const isNumeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
  return isNumeric ? Number(value) : NaN
}

function normalizeMin(minAmount) {
  const n = parseMinAmount(minAmount)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_AMOUNT
}

// text = ข้อความดิบที่ OCR อ่านได้ · confidence = ความมั่นใจเฉลี่ย 0-100 ของ OCR (ไม่บังคับ)
// คืน { status, amount (บาท เฉพาะ ok/low), minAmount, label (ป้ายที่ใช้อ่านยอด), reason }
export function analyzeReceiptText(text, { minAmount = DEFAULT_MIN_AMOUNT, confidence = null } = {}) {
  const min = normalizeMin(minAmount)
  const out = { status: CHECK.UNREADABLE, amount: null, minAmount: min, label: null, reason: null }
  const normalized = normalizeOcrText(text)
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean)

  const total = pickTotal(lines, detectBahtStyle(lines))
  if (total) {
    out.label = total.label
    if (total.satang > MAX_SATANG) return { ...out, reason: 'implausible' } // เลขใหญ่ผิดปกติ = OCR อ่านเพี้ยน → ไม่กล้าบอกว่ายอดเท่าไร
    out.amount = total.satang / 100
    out.status = total.satang >= Math.round(min * 100) ? CHECK.OK : CHECK.LOW
    return out
  }

  if (looksLikePaymentDoc(lines)) return { ...out, reason: 'noTotal' } // เป็นเอกสารจ่ายเงิน แต่หายอดรวมไม่เจอ (ตัดขอบ/เบลอ/ป้ายเพี้ยน)
  if (confidence !== null && confidence < LOW_CONFIDENCE) return { ...out, reason: 'lowConfidence' } // ขยะจากภาพไม่ชัด
  const chars = (normalized.match(/[\p{L}\p{N}]/gu) || []).length
  return { ...out, status: CHECK.NOT_DOC, reason: chars < MIN_TEXT_CHARS ? 'noText' : 'noDocWords' }
}

// ── 5) ข้อความที่แสดงให้ผู้ใช้ (ใช้ร่วมกันทั้งหน้าแลกของพนักงานและหน้าทดสอบของแอดมิน) ────────────────────
// ไม่ชี้ให้ไปหา HR — ไม่มีทางอุทธรณ์ในแอป บอกแค่วิธีถ่ายใหม่
const fmtMoney = (n) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const fmtMin = (n) => (Number.isInteger(n) ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : fmtMoney(n))

// → { pass: กดยืนยันได้ไหม, tone: 'ok' | 'warn' | 'block', title, detail }
export function describeCheck(result) {
  const min = normalizeMin(result?.minAmount)
  switch (result?.status) {
    case CHECK.OK:
      return { pass: true, tone: 'ok', title: `อ่านยอดได้ ${fmtMoney(result.amount)} บาท ✓`, detail: '' }
    case CHECK.SKIPPED:
      return {
        pass: true,
        tone: 'warn',
        title: 'เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้',
        detail: 'กดยืนยันการแลกได้เลย แอดมินจะดูรูปของคุณตอนอนุมัติ',
      }
    case CHECK.LOW:
      return {
        pass: false,
        tone: 'block',
        title: `อ่านยอดได้ ${fmtMoney(result.amount)} บาท ต่ำกว่าเกณฑ์ ${fmtMin(min)} บาท`,
        detail: `ต้องใช้ใบเสร็จที่ยอดสุทธิตั้งแต่ ${fmtMin(min)} บาทขึ้นไป — เลือกรูปใหม่เพื่อตรวจอีกครั้ง`,
      }
    case CHECK.NOT_DOC:
      // ไฟล์ที่เบราว์เซอร์เปิดเป็นรูปไม่ได้ (ตัวห่อ OCR ตัดสิน) — ไม่ใช่ "ใบเสร็จผิดชนิด" จึงใช้ข้อความของมันเอง
      if (result.reason === 'undecodable') {
        return {
          pass: false,
          tone: 'block',
          title: 'เปิดรูปนี้ไม่ได้',
          detail: 'ไฟล์นี้ไม่ใช่รูปภาพ หรือเป็นชนิดที่เครื่องนี้เปิดไม่ได้ — เลือกรูปใหม่ (เช่น JPG หรือ PNG)',
        }
      }
      return {
        pass: false,
        tone: 'block',
        title: 'รูปนี้ไม่ใช่ใบเสร็จ สลิปโอนเงิน หรือแคปออเดอร์',
        detail: 'ต้องเป็นรูปเอกสารที่เห็นตัวหนังสือและยอดรวมชัด (ไม่รับบิลเขียนมือ) — เลือกรูปใหม่',
      }
    case CHECK.UNREADABLE:
      return {
        pass: false,
        tone: 'block',
        title: 'อ่านยอดรวมในรูปไม่ได้',
        detail: 'ลองถ่ายใหม่ให้เห็นยอดรวมชัด ตัวหนังสือตั้งตรง ไม่ตัดขอบ ไม่มีเงาทับ แล้วเลือกรูปใหม่ (ต้องเป็นใบเสร็จ สลิป หรือแคปออเดอร์)',
      }
    case CHECK.LOAD_FAILED:
      return {
        pass: false,
        tone: 'block',
        title: 'โหลดตัวตรวจรูปไม่สำเร็จ',
        detail: 'ตรวจสัญญาณอินเทอร์เน็ตแล้วกด "ตรวจอีกครั้ง"',
      }
    default:
      return { pass: false, tone: 'block', title: 'ยังไม่ได้ตรวจรูป', detail: '' }
  }
}

// ข้อความกติกาที่โชว์ข้างช่องแนบรูป — พนักงานควรรู้เกณฑ์ก่อนถ่ายรูป ไม่ใช่มารู้ตอนโดนบล็อก
export function receiptRuleText(minAmount) {
  return `ยอดสุทธิตั้งแต่ ${fmtMin(normalizeMin(minAmount))} บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ`
}
