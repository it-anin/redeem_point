// สรุปผลการทดลองตรวจรูปตัวอย่าง (หน้าลับของแอดมิน /admin/ocr-test) — ตรรกะล้วน ไม่แตะ DOM/Firebase
// ใช้ตัดสินใจ "ด่านตรวจใบเสร็จผ่านเกณฑ์พร้อมเปิดใช้จริงหรือยัง" (ดู CLAUDE.md หัวข้อด่านตรวจใบเสร็จ → เกณฑ์ก่อนเปิดใช้จริง)
//   rows = [{ name, expected, result }]  — expected: 'pass' (ควรผ่าน) | 'fail' (ควรไม่ผ่าน) | '' (ยังไม่ระบุ)
//                                           result = ผลจาก checkFoodReceipt (null = ยังตรวจไม่เสร็จ)
// "ผ่าน/บล็อก" ใช้ตัวเดียวกับที่พนักงานเจอจริง (describeCheck(result).pass) — รวมกรณีตรวจไม่ได้แล้วปล่อยผ่าน (ง) ว่าเป็น "ผ่าน"

import { CHECK, describeCheck } from './foodReceipt'

export const EXPECT = Object.freeze({ NONE: '', PASS: 'pass', FAIL: 'fail' })

const passes = (row) => describeCheck(row.result).pass

export function summarizeSamples(rows) {
  const done = rows.filter((r) => r.result)
  const shouldPass = done.filter((r) => r.expected === EXPECT.PASS)
  const shouldFail = done.filter((r) => r.expected === EXPECT.FAIL)
  const times = done.map((r) => r.result.ms).filter((ms) => Number.isFinite(ms))
  return {
    checked: done.length,
    unlabeled: done.length - shouldPass.length - shouldFail.length,
    skipped: done.filter((r) => r.result.status === CHECK.SKIPPED).length, // เครื่องตรวจไม่ได้/เกินเวลา → ปล่อยผ่าน (ไม่ได้บอกอะไรเรื่องรูป)
    shouldPass: { total: shouldPass.length, blocked: shouldPass.filter((r) => !passes(r)).length }, //   ควรผ่านแต่ถูกบล็อก (พนักงานจริงโดนบล็อกผิด)
    shouldFail: { total: shouldFail.length, passed: shouldFail.filter(passes).length }, //              ไม่ควรผ่านแต่หลุดผ่าน (ด่านไม่ทำหน้าที่)
    timing: times.length ? { avgMs: times.reduce((a, b) => a + b, 0) / times.length, maxMs: Math.max(...times) } : null,
  }
}

const cell = (value) => String(value ?? '').replace(/[\t\r\n]+/g, ' ')

// ตารางแท็บคั่น (วางลง Excel/แชตได้) — ส่งผลทดลองกลับมาให้ดูโดยไม่ต้องพิมพ์ตาม
export function samplesToTsv(rows) {
  const header = ['file', 'expected', 'status', 'verdict', 'amount', 'label', 'reason', 'seconds']
  const lines = rows
    .filter((r) => r.result)
    .map((r) => [
      r.name,
      r.expected,
      r.result.status,
      passes(r) ? 'pass' : 'block',
      r.result.amount,
      r.result.label,
      r.result.reason,
      Number.isFinite(r.result.ms) ? (r.result.ms / 1000).toFixed(1) : '',
    ].map(cell).join('\t'))
  return [header.join('\t'), ...lines].join('\n')
}
