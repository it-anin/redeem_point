import {
  analyzeReceiptText,
  describeCheck,
  normalizeOcrText,
  parseMinAmount,
  receiptRuleText,
  isPassing,
  CHECK,
  DEFAULT_MIN_AMOUNT,
  DOC_WORDS,
  EXCLUDE_LABELS,
  TOTAL_LABELS,
} from './foodReceipt'
import { OCR_SAMPLES } from './foodReceipt.fixtures'

const run = (text, opts) => analyzeReceiptText(text, opts)

// ── สเปกป้าย (เขียนซ้ำกับตารางในโค้ด "โดยตั้งใจ") ────────────────────────────────────────
// เทสต์ด้านล่างวนตรวจพฤติกรรมจากสเปกนี้ + มีเทสต์เทียบว่าตารางในโค้ดตรงกับสเปก → ป้ายหาย/พิมพ์ผิด/ผิดระดับ เงียบไม่ได้
// (ถ้าวนตรวจจากตารางที่ export จากโค้ดตรงๆ ป้ายที่ถูกลบจะหายจากเทสต์ไปด้วย — mutation test เคยจับช่องโหว่นี้ได้)
// ⚠️ เพิ่ม/แก้/ลบป้ายใน foodReceipt.js = ต้องแก้ที่นี่ด้วย
const SPEC_TOTAL_LABELS = {
  1: [
    'ยอดรวมสุทธิ', 'ยอดสุทธิ', 'รวมสุทธิ', 'ราคาสุทธิ', 'ยอดเงินสุทธิ', 'ยอดชำระ', 'ยอดที่ต้องชำระ', 'ชำระทั้งสิ้น',
    'รวมทั้งสิ้น', 'รวมเงินทั้งสิ้น', 'รวมทั้งหมด', 'รวมราคาทั้งสิ้น', 'ราคารวมทั้งสิ้น', 'จำนวนเงินรวม', 'จำนวนเงินสุทธิ',
    'จำนวนเงิน', 'ยอดโอน', 'ยอดเงินโอน', 'grandtotal', 'nettotal', 'netamount', 'totalamount', 'amountdue', 'balancedue',
    'totalpayable', 'amountpayable', 'totaldue',
  ],
  2: ['ยอดรวม', 'ราคารวม', 'รวมเงิน', 'total'],
  3: ['รวม', 'จำนวน', 'amount'],
}
const SPEC_EXCLUDE_LABELS = [
  'เงินสด', 'เงินทอน', 'ทอนเงิน', 'รับเงิน', 'เงินรับ', 'รับมา', 'cash', 'change', 'tendered', 'vat', 'tax', 'ภาษี',
  'ค่าธรรมเนียม', 'ค่าบริการ', 'service', 'ค่าส่ง', 'ค่าจัดส่ง', 'ค่าขนส่ง', 'delivery', 'ค่าแพ็ค', 'ส่วนลด', 'discount',
  'คูปอง', 'coupon', 'แต้ม', 'tip', 'ทิป', 'subtotal', 'ราคาอาหาร', 'ค่าอาหาร', 'ยอดก่อน', 'คงเหลือ', 'balance',
]
const SPEC_DOC_WORDS = [
  'ใบเสร็จ', 'ใบกำกับภาษี', 'receipt', 'invoice', 'โอนเงิน', 'โอนสำเร็จ', 'รายการสำเร็จ', 'ชำระเงิน', 'รหัสอ้างอิง',
  'เลขที่รายการ', 'เลขที่อ้างอิง', 'promptpay', 'พร้อมเพย์', 'คำสั่งซื้อ', 'ออเดอร์', 'order', 'เงินสด', 'เงินทอน', 'vat',
  'ค่าธรรมเนียม', 'ค่าจัดส่ง',
]

// ── ข้อความจริงที่ Tesseract อ่านได้จากรูปสังเคราะห์ (ดู foodReceipt.fixtures.js) ───────────────────
// [ชื่อตัวอย่าง, สถานะที่ควรได้, ยอดที่ควรอ่านได้ (บาท) หรือ null, หมายเหตุ]
const SAMPLE_CASES = [
  // ควรอ่านยอดได้และผ่าน
  ['p1_seven', CHECK.OK, 236, 'ใบเสร็จร้านสะดวกซื้อ — ต้องไม่หยิบเงินสด 300 / เงินทอน 64 / VAT 15.44 มาเป็นยอด'],
  ['p2_restaurant', CHECK.OK, 588.5, 'ร้านอาหาร — ยอดสุทธิ 588.50 ชนะ "รวมเงิน 500.00" และไม่หยิบเงินสด 600.00'],
  ['p3_cafe_en', CHECK.OK, 285, 'ใบเสร็จอังกฤษ — Grand Total ชนะ Subtotal / Cash / Change'],
  ['p4_delivery', CHECK.OK, 200, 'แคปออเดอร์ ฿ ถูกอ่านเป็น 8 ("8200") → ต้องตีความเป็น 200 พอดีเกณฑ์ = ผ่าน'],
  ['p5_slip_kbank', CHECK.OK, 250, 'สลิปโอนเงิน — "จำนวนเงิน" ไม่ใช่ค่าธรรมเนียม 0.00'],
  ['p6_slip_scb', CHECK.OK, 1250, 'สลิป ยอดอยู่คนละบรรทัดกับป้าย "จํานวน:" + มีจุลภาคหลักพัน'],
  ['p7_thermal_faded', CHECK.OK, 236, 'กระดาษความร้อนจาง เอียง 3° (JPEG q40)'],
  ['p9_tilt5', CHECK.OK, 236, 'เอียง 5°'],
  ['p10_slip_small_jpeg', CHECK.OK, 250, 'แคปสลิปย่อเล็ก บีบอัด JPEG'],
  ['p11_photo_desk_en', CHECK.OK, 285, 'ถ่ายเอียงบนโต๊ะ (อังกฤษ)'],
  ['f10_tiny', CHECK.OK, 236, 'รูปเล็กมาก (กว้าง 200px) — บรรทัดรายการเพี้ยนแต่บรรทัดยอดอ่านได้'],
  ['f7_dark', CHECK.OK, 588.5, 'มืดมาก แต่ OCR ยังอ่านได้ → ผ่าน (กฎคือ "อ่านยอดได้" ไม่ใช่ "ภาพสวย")'],
  ['f5_handwritten_font', CHECK.OK, 230, 'ฟอนต์ลายมือ (ไม่ใช่ลายมือจริง — ลายมือจริง Tesseract อ่านไม่ได้ จะตกที่ ค.)'],
  // ยอดต่ำกว่าเกณฑ์
  ['f1_low', CHECK.LOW, 135, 'ยอด 135 < 200 — ไม่หยิบเงินสด 200 มาเป็นยอด'],
  ['f11_low_photo', CHECK.LOW, 135, 'ถ่ายเอียงบนโต๊ะ ยอด 135'],
  // ไม่ใช่เอกสารจ่ายเงิน
  ['f2_dish', CHECK.NOT_DOC, null, 'รูปอาหาร — แทบไม่มีข้อความ'],
  ['f3_menu', CHECK.NOT_DOC, null, 'เมนู มีราคาแต่ไม่มียอดรวม'],
  ['f4_sign', CHECK.NOT_DOC, null, 'ป้ายร้าน มีข้อความแต่ไม่ใช่เอกสารจ่ายเงิน'],
  // อ่านยอดไม่ได้
  ['f6_blurry', CHECK.UNREADABLE, null, 'เบลอหนัก → ขยะ ความมั่นใจต่ำ'],
  ['f9_tilt25', CHECK.UNREADABLE, null, 'เอียง 25° → ขยะ ความมั่นใจต่ำ'],
  ['f8_cropped_no_total', CHECK.UNREADABLE, null, 'ตัดขอบจนไม่เห็นบรรทัดยอด — ยังเห็นว่าเป็นใบเสร็จ'],
  ['p8_photo_desk', CHECK.UNREADABLE, null, 'ถ่ายเอียงบนโต๊ะ ป้าย "ยอดสุทธิ" เพี้ยน → หายอดรวมที่เชื่อถือได้ไม่เจอ (จุดอ่อนที่รู้ — ดู ADR)'],
]

describe('ข้อความจริงที่ OCR อ่านได้จากรูปสังเคราะห์ (เกณฑ์ 200 บาท)', () => {
  test('ตัวอย่างครบทุกชิ้นในไฟล์ fixtures ถูกเทสต์ (กันเพิ่มตัวอย่างแล้วลืมใส่ตาราง)', () => {
    expect(SAMPLE_CASES.map((c) => c[0]).sort()).toEqual(Object.keys(OCR_SAMPLES).sort())
  })

  test.each(SAMPLE_CASES)('%s → %s (%s) — %s', (name, status, amount) => {
    const { text, confidence } = OCR_SAMPLES[name]
    const r = run(text, { confidence })
    expect(r.status).toBe(status)
    expect(r.amount).toBe(amount)
  })

  test('เกณฑ์เปลี่ยนได้ต่อรางวัล: เกณฑ์ 100 → ยอด 135 ผ่าน, เกณฑ์ 300 → ยอด 236 ไม่ผ่าน', () => {
    expect(run(OCR_SAMPLES.f1_low.text, { minAmount: 100 }).status).toBe(CHECK.OK)
    expect(run(OCR_SAMPLES.p1_seven.text, { minAmount: 300 }).status).toBe(CHECK.LOW)
    expect(run(OCR_SAMPLES.p1_seven.text, { minAmount: 236 }).status).toBe(CHECK.OK) // เท่ากับเกณฑ์ = ผ่าน
  })
})

// ── normalize ─────────────────────────────────────────────────────────────────────

describe('normalizeOcrText', () => {
  test('สระอำที่ OCR อ่านเป็น "ํา" (นิคหิต+สระอา) → "ำ"', () => {
    expect(normalizeOcrText('จํานวนเงิน')).toBe('จำนวนเงิน')
    expect(normalizeOcrText('จำนวนเงิน')).toBe('จำนวนเงิน') // ของถูกอยู่แล้วต้องไม่เปลี่ยน
  })

  test('เลขไทย → เลขอารบิก, อักขระความกว้างศูนย์ถูกตัด, \\r\\n → \\n', () => {
    expect(normalizeOcrText('๒๕๐.๐๐')).toBe('250.00')
    expect(normalizeOcrText('ยอด​รวม')).toBe('ยอดรวม')
    expect(normalizeOcrText('a\r\nb\rc')).toBe('a\nb\nc')
  })

  test('แท็บ และช่องว่างพิเศษ (nbsp U+00A0 / figure U+2007 / narrow U+202F) ติดกันกี่ตัวก็ → ช่องว่างธรรมดาตัวเดียว', () => {
    expect(normalizeOcrText('a\tb  c d e')).toBe('a b c d e')
  })

  test('อักขระความกว้างศูนย์ครบทุกตัว (U+200B / U+200C / U+200D / U+FEFF) ถูกตัด', () => {
    expect(normalizeOcrText('ย​อ‌ด‍ร﻿วม')).toBe('ยอดรวม')
  })

  test('รับ null/undefined/ตัวเลขได้ ไม่ throw', () => {
    expect(normalizeOcrText(null)).toBe('')
    expect(normalizeOcrText(undefined)).toBe('')
    expect(normalizeOcrText(123)).toBe('123')
  })
})

// ── ขอบเกณฑ์ ──────────────────────────────────────────────────────────────────────

describe('เกณฑ์ยอด (เท่ากับเกณฑ์ = ผ่าน)', () => {
  test.each([
    ['ยอดสุทธิ 199.99', CHECK.LOW],
    ['ยอดสุทธิ 200.00', CHECK.OK],
    ['ยอดสุทธิ 200.01', CHECK.OK],
    ['ยอดสุทธิ 200', CHECK.OK],
    ['ยอดสุทธิ 199', CHECK.LOW],
    ['ยอดสุทธิ 0.00', CHECK.LOW],
  ])('เกณฑ์ 200: "%s" → %s', (text, status) => {
    expect(run(text, { minAmount: 200 }).status).toBe(status)
  })

  test('เกณฑ์ไม่ใส่ = ค่าเริ่มต้น 200; ค่าเพี้ยน (NaN/ติดลบ/ข้อความ) ถอยกลับไปค่าเริ่มต้น', () => {
    expect(DEFAULT_MIN_AMOUNT).toBe(200)
    expect(run('ยอดสุทธิ 199.00').status).toBe(CHECK.LOW)
    expect(run('ยอดสุทธิ 200.00').status).toBe(CHECK.OK)
    for (const bad of [NaN, -5, 'abc', undefined]) {
      expect(run('ยอดสุทธิ 199.00', { minAmount: bad }).minAmount).toBe(200)
    }
  })

  // Number(null) / Number('') / Number(false) / Number([]) ได้ 0 → ถ้าไม่ดัก "ค่าที่หายไป" จะกลายเป็นเกณฑ์ 0 = ผ่านทุกใบเสร็จแบบเงียบๆ
  test.each([[null], [''], ['   '], [false], [true], [[]], [[5]], [{}], [Infinity], [-Infinity], ['Infinity']])(
    'เกณฑ์ที่ไม่ใช่ตัวเลขจริง (%j) = ค่าเริ่มต้น 200 ไม่ใช่ 0',
    (bad) => {
      const r = run('ยอดสุทธิ 150.00', { minAmount: bad })
      expect(r.minAmount).toBe(200)
      expect(r.status).toBe(CHECK.LOW)
    },
  )

  test('ข้อความบอกเกณฑ์ใช้ค่าเดียวกับการตัดสิน (เกณฑ์หาย = 200 ทั้งตัดสินและข้อความ)', () => {
    expect(describeCheck({ status: CHECK.LOW, amount: 150, minAmount: null }).title).toContain('200')
    expect(describeCheck({ status: CHECK.LOW, amount: 150, minAmount: '' }).detail).toContain('200')
  })

  test.each([
    [0, 0],
    [200, 200],
    [150.5, 150.5],
    ['300', 300],
    [' 250 ', 250],
    ['1e3', 1000],
  ])('parseMinAmount(%j) = %s (ตัวเลขจริงเท่านั้น)', (input, expected) => {
    expect(parseMinAmount(input)).toBe(expected)
  })

  test.each([[undefined], [null], [''], ['  '], ['abc'], ['12abc'], [true], [false], [[]], [[5]], [{}], [NaN]])(
    'parseMinAmount(%j) = NaN (ไม่ใช่ตัวเลขจริง)',
    (input) => {
      expect(parseMinAmount(input)).toBeNaN()
    },
  )

  test('เกณฑ์เป็นสตริงตัวเลข/มีทศนิยมได้ (มาจากช่องกรอกของแอดมิน)', () => {
    expect(run('ยอดสุทธิ 150.50', { minAmount: '150.5' }).status).toBe(CHECK.OK)
    expect(run('ยอดสุทธิ 150.49', { minAmount: '150.5' }).status).toBe(CHECK.LOW)
    expect(run('ยอดสุทธิ 0.00', { minAmount: 0 }).status).toBe(CHECK.OK)
  })

  test('สุ่มยอด 0–5,000 บาท × เกณฑ์สุ่ม → ผ่านก็ต่อเมื่อยอด ≥ เกณฑ์', () => {
    let seed = 20261210
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    for (let i = 0; i < 400; i += 1) {
      const satang = Math.floor(rnd() * 500000)
      const min = Math.floor(rnd() * 400) + Math.floor(rnd() * 4) / 4 // ทศนิยม .00 .25 .50 .75
      const text = `ยอดสุทธิ ${(satang / 100).toFixed(2)}`
      const r = run(text, { minAmount: min })
      expect(r.amount).toBe(satang / 100)
      expect(r.status).toBe(satang >= Math.round(min * 100) ? CHECK.OK : CHECK.LOW)
    }
  })

  // ⚠️ เคสสุ่มข้างบนใช้เกณฑ์ .00/.25/.50/.75 ซึ่งเก็บเป็นเลขฐานสองได้ "พอดี" จึงไม่มีทางเจอบั๊กทศนิยม
  //    (mutation test เคยจับได้ว่าตัด Math.round ออกแล้วเทสต์ยังผ่าน) — เกณฑ์อย่าง 130.3 เก็บไม่พอดี: 130.3 × 100 = 13030.000000000002
  test('เกณฑ์ที่เก็บเป็นเลขฐานสองไม่พอดี (130.3 → 13030.000000000002): ยอดเท่าเกณฑ์ต้องผ่าน ต่ำกว่า 1 สตางค์ต้องไม่ผ่าน', () => {
    expect(130.3 * 100).toBeGreaterThan(13030) // ยืนยันว่ากรณีนี้เป็นกรณีที่เพี้ยนจริง ไม่ใช่เทสต์ลอยๆ
    for (const min of [130.3, 128.3, 1.1, 16.1, '130.3']) {
      const satang = Math.round(Number(min) * 100)
      expect(run(`ยอดสุทธิ ${(satang / 100).toFixed(2)}`, { minAmount: min }).status).toBe(CHECK.OK)
      expect(run(`ยอดสุทธิ ${((satang - 1) / 100).toFixed(2)}`, { minAmount: min }).status).toBe(CHECK.LOW)
    }
  })

  test('สุ่มเกณฑ์เป็นสตางค์ใดก็ได้ (1.00–999.99 บาท) × ยอดห่าง −1/0/+1 สตางค์ → ผ่านก็ต่อเมื่อไม่ต่ำกว่าเกณฑ์', () => {
    let seed = 7
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    for (let i = 0; i < 500; i += 1) {
      const minSatang = 100 + Math.floor(rnd() * 99900)
      const min = minSatang / 100
      for (const d of [-1, 0, 1]) {
        const r = run(`ยอดสุทธิ ${((minSatang + d) / 100).toFixed(2)}`, { minAmount: min })
        // คาดผลด้วยเลขจำนวนเต็มสตางค์ (ไม่ใช้สูตรเดียวกับโค้ดจริง)
        expect(r.status).toBe(d >= 0 ? CHECK.OK : CHECK.LOW)
      }
    }
  })
})

// ── เลือกบรรทัดยอดรวมให้ถูก ──────────────────────────────────────────────────────

describe('เลือกบรรทัดยอดรวม', () => {
  test('ไม่หยิบเงินสด/เงินทอน/VAT/ค่าบริการ/ส่วนลด/Subtotal มาเป็นยอด', () => {
    const text = ['รวมเงิน 135.00', 'เงินสด 500.00', 'เงินทอน 365.00', 'VAT 7% 8.83', 'ค่าบริการ 10% 13.50', 'ส่วนลด 20.00'].join('\n')
    const r = run(text)
    expect(r.amount).toBe(135)
    expect(r.status).toBe(CHECK.LOW)
  })

  test('มีแต่บรรทัดที่ไม่ใช่ยอด (เงินสด/เงินทอน) → หายอดไม่เจอ ไม่เดาเอาเงินสดมาเป็นยอด', () => {
    const r = run('ใบเสร็จรับเงิน\nเงินสด 600.00\nเงินทอน 11.50')
    expect(r.status).toBe(CHECK.UNREADABLE)
    expect(r.amount).toBeNull()
  })

  test('ป้ายสุทธิ (ระดับ 1) ชนะป้ายทั่วไป (ระดับ 2) แม้อยู่ก่อนหน้า', () => {
    expect(run('รวมเงิน 500.00\nยอดสุทธิ 588.50').amount).toBe(588.5)
    expect(run('ยอดสุทธิ 588.50\nรวมเงิน 500.00').amount).toBe(588.5)
  })

  test('ระดับเดียวกันหลายบรรทัด → เอาบรรทัดท้ายสุด (ยอดสุทธิอยู่ท้ายใบเสร็จ)', () => {
    expect(run('ยอดสุทธิ 588.50\nยอดสุทธิ (หลังหักส่วนลด) 530.00').amount).toBe(530)
  })

  test('ป้ายอังกฤษ: Grand Total / Net Total / Total / Amount Due; Subtotal ไม่นับ', () => {
    expect(run('Subtotal 100.00\nGrand Total 107.00').amount).toBe(107)
    expect(run('Net Total 250.00').amount).toBe(250)
    expect(run('Total 285.00').amount).toBe(285)
    expect(run('Amount Due 410.00').amount).toBe(410)
    expect(run('Subtotal 285.00').status).toBe(CHECK.UNREADABLE) // มีแต่ Subtotal = ยังไม่ใช่ยอดสุดท้าย
  })

  test('ป้ายถูกแทรกช่องว่าง/ตัวพิมพ์ต่างกันก็จับได้', () => {
    expect(run('ยอด สุทธิ   250.00').amount).toBe(250)
    expect(run('GRAND   TOTAL 250.00').amount).toBe(250)
    expect(run('grand total 250.00').amount).toBe(250)
  })

  test('ป้ายกำกวมระดับ 3 ("รวม"/"จำนวน"/"amount") ต้องเป็นรูปแบบเงินจริง — "รวม 3 รายการ" ไม่ใช่ยอด', () => {
    expect(run('ใบเสร็จรับเงิน\nรวม 3 รายการ').status).toBe(CHECK.UNREADABLE)
    expect(run('ใบเสร็จรับเงิน\nรวม 230 บาท').amount).toBe(230)
    expect(run('ใบเสร็จรับเงิน\nรวม 230.00').amount).toBe(230)
    expect(run('ใบเสร็จรับเงิน\nรวม 230').status).toBe(CHECK.UNREADABLE) // ตัวเลขลอยๆ ไม่มีทศนิยม/บาท
  })

  test('หัวตาราง "จำนวนเงิน" ที่มีหลายคำ ไม่ยืมตัวเลขของรายการบรรทัดล่างมาเป็นยอด', () => {
    const text = ['ลำดับ รายการ จำนวน ราคา จำนวนเงิน', 'ข้าวผัด 2 80.00 160.00', 'รวมเงิน 160.00'].join('\n')
    expect(run(text).amount).toBe(160)
    // ไม่มีบรรทัด "รวมเงิน": ต้องไม่หยิบ 160.00 ของรายการแรกมาเป็นยอด (เดิมจะผ่านด้วยยอดที่ผิด)
    expect(run(['ใบเสร็จรับเงิน', 'ลำดับ รายการ จำนวน ราคา จำนวนเงิน', 'ข้าวผัด 2 80.00 160.00'].join('\n')).status).toBe(CHECK.UNREADABLE)
  })

  test('บรรทัดมีป้ายซ้อนในวงเล็บ/หน่วย: "รวมทั้งสิ้น (6 รายการ) 236.00" → 236 (ไม่ใช่ 6)', () => {
    expect(run('รวมทั้งสิ้น (6 รายการ) 236.00').amount).toBe(236)
    expect(run('รวมทั้งสิ้น 3 รายการ 236.00 บาท').amount).toBe(236)
  })

  test('ตัวเลข % และหลักเดียวไม่ใช่ยอด', () => {
    expect(run('Total (incl. VAT 7%) 285.00').amount).toBe(285)
    expect(run('Total 5').status).toBe(CHECK.UNREADABLE)
    expect(run('ยอดรวม x2').status).toBe(CHECK.UNREADABLE)
  })

  test('บรรทัดที่ขึ้นต้นด้วยป้ายที่ไม่ใช่ยอด แม้มีคำว่ารวมอยู่ท้ายบรรทัด → ไม่ใช่ยอด', () => {
    // "VAT 7% (รวมในราคาสินค้า) 15.44" ขึ้นต้นด้วย vat
    expect(run('ใบเสร็จ\nVAT 7% (รวมในราคาสินค้า) 15.44').status).toBe(CHECK.UNREADABLE)
  })

  // วนตรวจ "ทุกป้าย" ในสเปกป้ายกันยอด: บรรทัดสุดท้ายมีป้ายกว้าง (Amount) ตามหลังป้ายกันยอด และเป็นบรรทัดท้ายสุดของระดับเดียวกัน
  // → ถ้าป้ายกันยอดตัวใดหายไป/พิมพ์ผิด ยอดของบรรทัดนั้น (999) จะแซงยอดจริง (236)
  test.each(SPEC_EXCLUDE_LABELS)('ป้ายกันยอด "%s" นำหน้า → ข้ามทั้งบรรทัด แม้ตามด้วยป้ายกว้าง', (label) => {
    expect(run(`Amount 236.00\n${label} Amount 999.00`).amount).toBe(236)
  })

  test('"ราคาก่อน VAT" / "ราคาก่อนภาษี" ถูกกันด้วยป้าย vat / ภาษี', () => {
    expect(run('Amount 236.00\nราคาก่อน VAT Amount 220.56').amount).toBe(236)
    expect(run('Amount 236.00\nราคาก่อนภาษี Amount 220.56').amount).toBe(236)
  })

  test.each(['เงินสด 500.00', 'เงินทอน 264.00', 'Cash 500.00', 'Change 264.00'])(
    'ป้ายยอดเดี่ยวๆ ตามด้วยบรรทัด "%s" → ไม่ยืมเงินสด/เงินทอนมาเป็นยอด',
    (next) => {
      const r = run(`ใบเสร็จรับเงิน\nยอดรวมสุทธิ\n${next}`)
      expect(r.status).toBe(CHECK.UNREADABLE)
      expect(r.amount).toBeNull()
    },
  )

  test('บรรทัดยอดมีตัวเลขหลายตัว: เอาตัวท้ายที่เป็นรูปแบบเงิน — ไม่ใช่ตัวแรก ไม่ใช่จำนวนชิ้นท้ายบรรทัด', () => {
    expect(run('ยอดรวม 3 x 79.00 237.00').amount).toBe(237) //   ราคาต่อชิ้นอยู่ก่อนยอด
    expect(run('รวมเงิน 236.00 (12 ชิ้น)').amount).toBe(236) //  จำนวนชิ้นอยู่หลังยอด
  })
})

// ── ตารางป้ายยอดรวม (วนตรวจทุกป้าย) ──────────────────────────────────────────────────

describe('ตารางป้ายในโค้ดตรงกับสเปกในเทสต์ (กันป้ายหาย/พิมพ์ผิด/ผิดระดับเงียบๆ)', () => {
  test.each([1, 2, 3])('ป้ายยอดรวมระดับ %s', (tier) => {
    const inCode = TOTAL_LABELS.filter(([, t]) => t === tier).map(([label]) => label)
    expect([...inCode].sort()).toEqual([...SPEC_TOTAL_LABELS[tier]].sort())
  })

  test('ไม่มีป้ายยอดรวมที่ระดับนอก 1-3', () => {
    expect(TOTAL_LABELS.filter(([, t]) => ![1, 2, 3].includes(t))).toEqual([])
  })

  test('ป้ายกันยอด', () => {
    expect([...EXCLUDE_LABELS].sort()).toEqual([...SPEC_EXCLUDE_LABELS].sort())
  })

  test('คำที่บอกว่าเป็นเอกสารจ่ายเงิน', () => {
    expect([...DOC_WORDS].sort()).toEqual([...SPEC_DOC_WORDS].sort())
  })
})

describe('ตารางป้ายยอดรวม (วนตรวจพฤติกรรมตามสเปก)', () => {
  const allLabels = Object.values(SPEC_TOTAL_LABELS).flat()

  test.each(allLabels)('"%s" จับเป็นป้ายยอดได้', (label) => {
    expect(run(`${label} 999.00`).amount).toBe(999)
  })

  // ระดับป้ายตัดสินว่าบรรทัดไหนชนะ: ระดับต่ำ (สุทธิ) ชนะระดับสูงกว่า "แม้อยู่ก่อนหน้า" — ป้ายใดถูกใส่ระดับผิด ยอดบรรทัดท้าย (222) จะแซง
  test.each(SPEC_TOTAL_LABELS[1])('ป้ายระดับ 1 "%s" ชนะป้ายระดับ 2 และ 3 ที่อยู่หลังมัน', (label) => {
    expect(run(`${label} 999.00\nTotal 222.00\nรวม 111.00`).amount).toBe(999)
  })

  test.each(SPEC_TOTAL_LABELS[2])('ป้ายระดับ 2 "%s" ชนะป้ายระดับ 3 ที่อยู่หลังมัน', (label) => {
    expect(run(`${label} 999.00\nรวม 111.00`).amount).toBe(999)
  })

  test.each(SPEC_TOTAL_LABELS[3])(
    'ป้ายกว้างระดับ 3 "%s": ตัวเลขลอยๆ ไม่ใช่ยอด แต่มีทศนิยม/คำว่าบาทใช้ได้',
    (label) => {
      expect(run(`ใบเสร็จรับเงิน\n${label} 230`).status).toBe(CHECK.UNREADABLE)
      expect(run(`ใบเสร็จรับเงิน\n${label} 230.00`).amount).toBe(230)
      expect(run(`ใบเสร็จรับเงิน\n${label} 230 บาท`).amount).toBe(230)
    },
  )
})

// ── ยอดอยู่คนละบรรทัดกับป้าย ───────────────────────────────────────────────────────

describe('ยอดอยู่บรรทัดถัดไป (สลิปบางธนาคาร)', () => {
  test('ป้ายเดี่ยวๆ → ใช้ยอดบรรทัดถัดไป แม้มีบรรทัดว่างคั่น', () => {
    expect(run('จำนวน:\n\n1,250.00 THB').amount).toBe(1250)
    expect(run('จำนวนเงิน\n250.00 บาท').amount).toBe(250)
    expect(run('ยอดรวมสุทธิ\n\n\n350.00').amount).toBe(350)
  })

  test('ไม่ยืมตัวเลขข้ามป้ายอื่น (เช่น ค่าธรรมเนียม)', () => {
    expect(run('จำนวน:\nค่าธรรมเนียม: 0.00 THB').status).toBe(CHECK.UNREADABLE)
  })

  test('มองต่ำกว่าป้าย ไม่เกิน 2 บรรทัดที่ไม่ว่าง', () => {
    expect(run('จำนวนเงิน\nบรรทัดคั่น 1\nบรรทัดคั่น 2\n999.00').status).toBe(CHECK.UNREADABLE)
    expect(run('จำนวนเงิน\nบรรทัดคั่น 1\n999.00').amount).toBe(999)
  })

  test('บรรทัดที่ป้ายมีคำอื่นปน (หัวตาราง) ไม่เข้าข่ายมองบรรทัดถัดไป', () => {
    expect(run('รายการ จำนวนเงิน\n250.00').status).toBe(CHECK.UNREADABLE)
  })
})

// ── รูปแบบตัวเลข ──────────────────────────────────────────────────────────────────

describe('รูปแบบตัวเลขเงิน', () => {
  test.each([
    ['ยอดสุทธิ 1,250.00', 1250],
    ['ยอดสุทธิ 12,345,678', null], // เกิน 7 หลัก → ไม่ใช่ยอดเงิน (เลขรหัส)
    ['ยอดสุทธิ 1250', 1250],
    ['ยอดสุทธิ 250,00', 250], //      ทศนิยมแบบจุลภาค
    ['ยอดสุทธิ 250 . 00', 250], //    OCR แทรกช่องว่างรอบจุด
    ['ยอดสุทธิ 250. 00', 250],
    ['ยอดสุทธิ ฿250', 250],
    ['ยอดสุทธิ 250฿', 250],
    ['ยอดสุทธิ 250 บาท', 250],
    ['ยอดสุทธิ 250.00 THB', 250],
    ['ยอดสุทธิ 250.00 Baht', 250],
    ['ยอดสุทธิ B250', 250], //         ฿ ที่ OCR อ่านเป็น B
    ['ยอดสุทธิ 2OO.OO', 200], //       O แทน 0
    ['ยอดสุทธิ ๒๕๐.๐๐', 250], //       เลขไทย
    ['ยอดสุทธิ 250.5', 250.5],
    ['ยอดสุทธิ (250.00)', 250], //      วงเล็บรอบตัวเลข
    ['ยอดสุทธิ: 250.00.', 250], //      จุดท้ายประโยค
    ['ยอดสุทธิ "250.00"', 250], //      เครื่องหมายคำพูด
  ])('%s → %s', (text, amount) => {
    expect(run(text).amount).toBe(amount)
  })

  test('ยอดติดลบ (ส่วนลด) ไม่ถูกเอามาเป็นยอดรวม', () => {
    expect(run('ใบเสร็จ\nยอดสุทธิ -40.00').status).toBe(CHECK.UNREADABLE)
  })

  test('เลขยาวเกิน 7 หลัก (บาร์โค้ด/เลขอ้างอิง) หลังป้ายยอดไม่ใช่ยอด → ข้ามไปใช้ป้ายถัดไป', () => {
    expect(run('ยอดชำระ 8851234567890\nTotal 236.00').amount).toBe(236)
  })

  test('เลขใหญ่ผิดปกติ (> 1,000,000 บาท) = OCR อ่านเพี้ยน → ไม่บอกยอด ไม่ผ่านอัตโนมัติ', () => {
    const r = run('ยอดสุทธิ 99,999.00', { minAmount: 200 })
    expect(r.status).toBe(CHECK.OK)
    const huge = run('ยอดสุทธิ 5,000,000.00')
    expect(huge.status).toBe(CHECK.UNREADABLE)
    expect(huge.reason).toBe('implausible')
    expect(huge.amount).toBeNull()
  })

  test('ขอบยอดใหญ่ผิดปกติ: 1,000,000.00 ยังอ่านเป็นยอดได้ แต่ 1,000,000.01 ไม่', () => {
    expect(run('ยอดสุทธิ 1,000,000.00').amount).toBe(1000000)
    expect(run('ยอดสุทธิ 1,000,000.01').reason).toBe('implausible')
  })
})

// ── ฿ ที่ถูกอ่านเป็น 8 / B ────────────────────────────────────────────────────────

describe('สไตล์ ฿ (฿ ถูก OCR อ่านเป็น 8)', () => {
  const delivery = (total) => [
    'สรุปคำสั่งซื้อ',
    'ข้าวมันไก่ทอด x1 865',
    'ข้าวมันไก่ต้ม x1 875',
    'ก๋วยเตี๋ยวไก่ x1 875',
    'ราคาอาหาร 8215',
    'ค่าจัดส่ง 825',
    'ส่วนลด -B40',
    `ยอดรวมสุทธิ ${total}`,
  ].join('\n')

  test('เอกสารที่ตัวเลขเกือบทุกตัวขึ้นต้น 8/B → ตัด 8 นำหน้า: "8200" = ฿200', () => {
    const r = run(delivery('8200'))
    expect(r.amount).toBe(200)
    expect(r.status).toBe(CHECK.OK)
  })

  test('ตัด 8 แล้วต่ำกว่าเกณฑ์จริงก็บล็อกได้: "8150" = ฿150 → ต่ำกว่า 200', () => {
    const r = run(delivery('8150'))
    expect(r.amount).toBe(150)
    expect(r.status).toBe(CHECK.LOW)
  })

  test('คอลัมน์จำนวนชิ้นหลักเดียวที่แยกเป็นโทเค็น ("1", "2") ไม่นับเป็นตัวเลขเงิน → ยังตรวจพบสไตล์ ฿', () => {
    const text = [
      'สรุปคำสั่งซื้อ',
      'ข้าวมันไก่ทอด 1 865',
      'ข้าวมันไก่ต้ม 1 875',
      'ก๋วยเตี๋ยวไก่ 2 8150',
      'ราคาอาหาร 8215',
      'ค่าจัดส่ง 825',
      'ยอดรวมสุทธิ 8200',
    ].join('\n')
    expect(run(text).amount).toBe(200)
  })

  test('ใบเสร็จทั่วไปที่มีตัวเลขขึ้นต้น 8 แค่บางตัว ไม่ถูกตัด: ยอด 850.00 ยังเป็น 850', () => {
    const text = ['ข้าวผัด 80.00', 'ผัดไทย 70.00', 'น้ำเปล่า 20.00', 'รวมเงิน 170.00', 'ยอดสุทธิ 850.00'].join('\n')
    expect(run(text).amount).toBe(850)
  })

  test('ตัวเลขเดี่ยวๆ ที่ขึ้นต้น 8 (ไม่มีหลักฐานสไตล์ ฿) ไม่ถูกตัด → "8200" คืออ่านตามตัวอักษร (หละหลวมฝั่งผ่าน)', () => {
    expect(run('ยอดรวมสุทธิ 8200').amount).toBe(8200)
    expect(run('ยอดรวมสุทธิ 850').amount).toBe(850)
  })

  test('ใบเสร็จที่ราคาขึ้นต้น 8 หลายรายการ แต่ไม่ถึง 80% (3 จาก 6 ตัว) ไม่ใช่สไตล์ ฿ → ยอด 850.00 ไม่ถูกตัดเป็น 50', () => {
    const text = [
      'ข้าวมันไก่ 85.00',
      'ผัดไทย 80.00',
      'ไก่ย่าง 180.00',
      'ต้มยำกุ้ง 250.00',
      'ปลาทอด 255.00',
      'รวมทั้งสิ้น 850.00',
    ].join('\n')
    const r = run(text)
    expect(r.amount).toBe(850)
    expect(r.status).toBe(CHECK.OK)
  })

  test('หลักฐานสไตล์ ฿ ต้องมีตัวเลขอย่างน้อย 4 ตัว: ใบเสร็จเล็กที่มีแค่ 3 ตัว (ขึ้นต้น 8 หมด) ไม่ถูกตัด', () => {
    expect(run('ข้าวผัด 85.00\nน้ำเปล่า 80.00\nยอดสุทธิ 850.00').amount).toBe(850)
  })
})

// ── ไม่ใช่เอกสาร / อ่านไม่ได้ ──────────────────────────────────────────────────────

describe('แยก ข. ไม่ใช่เอกสารจ่ายเงิน / ค. อ่านยอดไม่ได้', () => {
  test('ข้อความว่าง/แทบไม่มีตัวอักษร → ไม่ใช่เอกสาร (noText)', () => {
    for (const t of ['', '   ', '=', "='", null, undefined]) {
      const r = run(t)
      expect(r.status).toBe(CHECK.NOT_DOC)
      expect(r.reason).toBe('noText')
    }
  })

  test('มีข้อความชัดเจนแต่ไม่มีคำของเอกสารจ่ายเงิน (ป้ายร้าน/เมนู) → ไม่ใช่เอกสาร (noDocWords)', () => {
    const r = run('ร้านก๋วยเตี๋ยวป้านิด\nเปิด 07.00 - 15.00 น.\nโทร 081-234-5678', { confidence: 90 })
    expect(r.status).toBe(CHECK.NOT_DOC)
    expect(r.reason).toBe('noDocWords')
  })

  test('เมนูที่มีราคาหลายบรรทัดแต่ไม่มียอดรวม → ไม่ใช่เอกสาร (ไม่เดาราคาเมนูเป็นยอด)', () => {
    const r = run('เมนูแนะนำ\nข้าวผัดกุ้ง 80\nต้มยำกุ้ง 350\nส้มตำ 60', { confidence: 93 })
    expect(r.status).toBe(CHECK.NOT_DOC)
  })

  test('ขยะจากภาพไม่ชัด (ความมั่นใจต่ำ ไม่มีคำเอกสาร) → อ่านไม่ได้ ไม่ใช่ "ไม่ใช่เอกสาร"', () => {
    const r = run('Yn thet by Vt 0 Bue we\nTASS LET RENEE 5 ae', { confidence: 48 })
    expect(r.status).toBe(CHECK.UNREADABLE)
    expect(r.reason).toBe('lowConfidence')
  })

  test('ความมั่นใจต่ำแต่เห็นว่าเป็นใบเสร็จ → noTotal (เป็นเอกสาร แต่หายอดไม่เจอ)', () => {
    const r = run('ใบเสร็จรับเงิน\nข้าวผัด 80.00', { confidence: 40 })
    expect(r.status).toBe(CHECK.UNREADABLE)
    expect(r.reason).toBe('noTotal')
  })

  test('ไม่ส่งค่าความมั่นใจ = ไม่ใช้เกณฑ์ความมั่นใจ (ไม่มี confidence ห้ามกลายเป็นขยะ)', () => {
    expect(run('คำภาษาไทยธรรมดาที่ไม่ใช่เอกสารจ่ายเงิน').status).toBe(CHECK.NOT_DOC)
  })

  test('ขอบความมั่นใจ: เท่ากับ 60 ยังไม่ถือเป็นขยะ (ข.) ต่ำกว่านั้นจึงเป็น ค.', () => {
    const t = 'คำภาษาไทยธรรมดาที่ไม่ใช่เอกสารจ่ายเงิน'
    expect(run(t, { confidence: 60 }).status).toBe(CHECK.NOT_DOC)
    expect(run(t, { confidence: 59.9 }).status).toBe(CHECK.UNREADABLE)
  })

  test('ขอบจำนวนตัวอักษร: 5 ตัว = แทบไม่มีข้อความ (noText) · 6 ตัว = มีข้อความแต่ไม่ใช่เอกสาร (noDocWords)', () => {
    expect(run('abcde').reason).toBe('noText')
    expect(run('abcdef').reason).toBe('noDocWords')
  })

  test('คำเอกสารถูกจับได้จากหลายแบบ: ใบเสร็จ/สลิป/พร้อมเพย์/ออเดอร์/Receipt', () => {
    for (const t of ['ใบเสร็จรับเงิน', 'โอนเงินสำเร็จ', 'ชำระผ่าน พร้อมเพย์', 'สรุปคำสั่งซื้อ', 'RECEIPT', 'รหัสอ้างอิง 12345']) {
      expect(run(t).status).toBe(CHECK.UNREADABLE) // เป็นเอกสาร แต่ไม่มียอด
    }
  })

  test.each(SPEC_DOC_WORDS)('คำเอกสาร "%s" ทำให้เห็นว่าเป็นเอกสารจ่ายเงิน (ค. ไม่ใช่ ข.)', (word) => {
    expect(run(word).status).toBe(CHECK.UNREADABLE)
  })

  test('ป้ายยอดรวม (ระดับ 1-2) แม้ไม่มีตัวเลข ก็บอกว่าเป็นเอกสารจ่ายเงิน — Subtotal ไม่ต้องมีคำของตัวเอง', () => {
    expect(run('Subtotal').status).toBe(CHECK.UNREADABLE)
    expect(run('Grand Total').status).toBe(CHECK.UNREADABLE)
  })
})

// ── ข้อความที่แสดงให้ผู้ใช้ ─────────────────────────────────────────────────────────

describe('describeCheck', () => {
  const lowResult = { status: CHECK.LOW, amount: 135, minAmount: 200 }

  test('ผ่าน: โชว์ยอดที่อ่านได้ ไม่ใช่ข้อความ "ยืนยันว่าเป็นค่าอาหาร"', () => {
    const d = describeCheck({ status: CHECK.OK, amount: 1250, minAmount: 200 })
    expect(d).toEqual({ pass: true, tone: 'ok', title: 'อ่านยอดได้ 1,250.00 บาท ✓', detail: '' })
    expect(d.title).not.toMatch(/ค่าอาหาร/)
  })

  test('ยอดต่ำกว่าเกณฑ์: บอกยอดที่อ่านได้ + เกณฑ์ + ให้เลือกรูปใหม่', () => {
    const d = describeCheck(lowResult)
    expect(d.pass).toBe(false)
    expect(d.tone).toBe('block')
    expect(d.title).toBe('อ่านยอดได้ 135.00 บาท ต่ำกว่าเกณฑ์ 200 บาท')
    expect(d.detail).toContain('200')
    expect(d.detail).toContain('เลือกรูปใหม่')
  })

  test('เกณฑ์มีทศนิยมแสดงเป็นทศนิยม; เกณฑ์หลักพันมีจุลภาค', () => {
    expect(describeCheck({ ...lowResult, minAmount: 150.5 }).title).toContain('150.50 บาท')
    expect(describeCheck({ ...lowResult, minAmount: 1500 }).title).toContain('1,500 บาท')
  })

  test.each([CHECK.LOW, CHECK.NOT_DOC, CHECK.UNREADABLE, CHECK.LOAD_FAILED])(
    'ข้อความที่บล็อก (%s) ไม่ชี้ไปหา HR/แอดมิน — ไม่มีทางอุทธรณ์ในแอป',
    (status) => {
      const d = describeCheck({ ...lowResult, status })
      expect(d.pass).toBe(false)
      expect(`${d.title}${d.detail}`).not.toMatch(/HR|แอดมิน|ติดต่อ/)
    },
  )

  // ข้อความกติกาที่โชว์ข้างช่องแนบรูป (พนักงานต้องรู้เกณฑ์ก่อนถ่ายรูป ไม่ใช่รู้ตอนโดนบล็อก)
  test.each([
    [200, 'ยอดสุทธิตั้งแต่ 200 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'],
    [1500, 'ยอดสุทธิตั้งแต่ 1,500 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'],
    [150.5, 'ยอดสุทธิตั้งแต่ 150.50 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'],
    ['300', 'ยอดสุทธิตั้งแต่ 300 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'],
    [null, 'ยอดสุทธิตั้งแต่ 200 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'], // ค่าหาย = 200 เหมือนตอนตัดสิน
    [undefined, 'ยอดสุทธิตั้งแต่ 200 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ'],
  ])('receiptRuleText(%j)', (min, expected) => {
    expect(receiptRuleText(min)).toBe(expected)
  })

  test('ไฟล์ที่เปิดเป็นรูปไม่ได้ (NOT_DOC + reason undecodable): ข้อความเฉพาะ ไม่ใช่ "ไม่ใช่ใบเสร็จ" และไม่ชี้ไปหาแอดมิน', () => {
    const d = describeCheck({ status: CHECK.NOT_DOC, reason: 'undecodable', minAmount: 200 })
    expect(d.pass).toBe(false)
    expect(d.tone).toBe('block')
    expect(d.title).toBe('เปิดรูปนี้ไม่ได้')
    expect(d.detail).toContain('เลือกรูปใหม่')
    expect(`${d.title}${d.detail}`).not.toMatch(/HR|แอดมิน|ติดต่อ|ใบเสร็จ/)
    // เหตุผลอื่นของ ข. ยังได้ข้อความเดิม
    expect(describeCheck({ status: CHECK.NOT_DOC, reason: 'noDocWords' }).title).toBe('รูปนี้ไม่ใช่ใบเสร็จ สลิปโอนเงิน หรือแคปออเดอร์')
    expect(describeCheck({ status: CHECK.NOT_DOC }).title).toBe('รูปนี้ไม่ใช่ใบเสร็จ สลิปโอนเงิน หรือแคปออเดอร์')
  })

  test('อ่านไม่ได้: แนะนำวิธีถ่ายใหม่ครบ 4 ข้อ', () => {
    const { detail } = describeCheck({ status: CHECK.UNREADABLE })
    for (const w of ['ยอดรวมชัด', 'ตั้งตรง', 'ไม่ตัดขอบ', 'ไม่มีเงา']) expect(detail).toContain(w)
  })

  test('ง. ปล่อยผ่าน: กดยืนยันได้ + บอกว่าแอดมินจะดูรูป (ไม่ใช่ข้อความเตือนน่ากลัว)', () => {
    const d = describeCheck({ status: CHECK.SKIPPED })
    expect(d.pass).toBe(true)
    expect(d.tone).toBe('warn')
    expect(d.detail).toContain('แอดมิน')
  })

  test('สถานะแปลก/ไม่มีผล → ไม่ผ่าน (ปลอดภัยไว้ก่อน)', () => {
    expect(describeCheck(undefined).pass).toBe(false)
    expect(describeCheck({ status: 'whatever' }).pass).toBe(false)
  })

  test('pass ของ describeCheck ตรงกับ isPassing ทุกสถานะ', () => {
    for (const status of Object.values(CHECK)) {
      expect(describeCheck({ status, amount: 250, minAmount: 200 }).pass).toBe(isPassing(status))
    }
  })
})

describe('isPassing', () => {
  test('ผ่านเฉพาะ ok และ skipped (ง.)', () => {
    expect(isPassing(CHECK.OK)).toBe(true)
    expect(isPassing(CHECK.SKIPPED)).toBe(true)
    for (const s of [CHECK.LOW, CHECK.NOT_DOC, CHECK.UNREADABLE, CHECK.LOAD_FAILED, undefined, null, 'checking']) {
      expect(isPassing(s)).toBe(false)
    }
  })
})
