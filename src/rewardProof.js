// ชนิดหลักฐานของรางวัล — ตรรกะล้วน (ไม่แตะ Firebase/DOM) ใช้ร่วมกันทั้งฟอร์มรางวัลฝั่งแอดมินและหน้าแลกของพนักงาน
// เหมือน pointsLedger.js: นิยามอยู่ที่เดียว หน้าจอไม่เขียนเงื่อนไขซ้ำเอง
//
// ฟิลด์บน rewards/{id}:
//   requireProof      ต้องแนบรูปหลักฐานไหม (ของเดิม — ไม่เปลี่ยนความหมาย)
//   proofKind         'any' = รูปอะไรก็ได้ (พฤติกรรมเดิม) · 'foodReceipt' = ตรวจใบเสร็จ/สลิป/แคปออเดอร์ที่ยอดสุทธิถึงเกณฑ์ (foodReceipt.js)
//   minReceiptAmount  ยอดใบเสร็จขั้นต่ำ (บาท) ใช้เมื่อ proofKind = 'foodReceipt' — ไม่มี/ใช้ไม่ได้ = 200
// รางวัลเดิมที่ไม่มี proofKind ถือเป็น 'any' → ไม่ต้อง migrate และไม่มีด่านใหม่โผล่ให้รางวัลเก่า
// สวิตช์ปิดฉุกเฉิน: แอดมินสลับ proofKind กลับเป็น 'any' ในหน้าจัดการรางวัล (มีผลกับพนักงานที่เปิดหน้าหลักครั้งถัดไป — ไม่ต้อง deploy)

import { DEFAULT_MIN_AMOUNT, parseMinAmount } from './foodReceipt'

export const PROOF_KIND = Object.freeze({ ANY: 'any', FOOD_RECEIPT: 'foodReceipt' })

// เฉพาะค่าที่รู้จักเท่านั้นถึงเปิดด่านตรวจ — ค่าแปลก/พิมพ์ผิด/ค่าจากเวอร์ชันอื่น = 'any' (ไม่เพิ่มด่านบล็อกโดยไม่ตั้งใจ)
export function resolveProofKind(value) {
  return value === PROOF_KIND.FOOD_RECEIPT ? PROOF_KIND.FOOD_RECEIPT : PROOF_KIND.ANY
}

// ยอดขั้นต่ำที่ใช้จริง: ต้องเป็น "จำนวนจำกัดที่มากกว่า 0" (รับเลขหรือสตริงตัวเลข) ไม่งั้น 200
// "เป็นตัวเลขจริงไหม" ใช้นิยามเดียวกับโมดูลกฎ (parseMinAmount — null/''/false/[] ไม่ใช่ตัวเลข ไม่กลายเป็น 0)
// ต่างจากโมดูลกฎตรง "0": ที่ระดับรางวัล 0 ถือว่าใช้ไม่ได้ (ฟอร์มกั้น min=1) — อยากให้ผ่านทุกรูปให้ปิดด่านด้วย proofKind = 'any' แทนเกณฑ์ 0
export function resolveMinReceiptAmount(value) {
  const n = parseMinAmount(value)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MIN_AMOUNT
}

// รางวัลนี้ต้องแนบหลักฐานอย่างไร (หน้าแลกของพนักงาน)
//   ไม่ต้องแนบ        → { required: false, kind: 'any', minAmount: null } — ไม่ดู proofKind ที่อาจค้างอยู่ (ติ๊กออกแล้วต้องไม่มีด่านใดๆ)
//   แนบรูปอะไรก็ได้   → { required: true, kind: 'any', minAmount: null }
//   ตรวจใบเสร็จ       → { required: true, kind: 'foodReceipt', minAmount: <บาท> }
export function proofRequirement(reward) {
  if (!reward || !reward.requireProof) return { required: false, kind: PROOF_KIND.ANY, minAmount: null }
  const kind = resolveProofKind(reward.proofKind)
  return {
    required: true,
    kind,
    minAmount: kind === PROOF_KIND.FOOD_RECEIPT ? resolveMinReceiptAmount(reward.minReceiptAmount) : null,
  }
}

// ── ฟอร์มรางวัลฝั่งแอดมิน ─────────────────────────────────────────────────────────────

// ค่าตั้งต้นของส่วนหลักฐานในฟอร์ม (ช่องตัวเลขเป็นสตริง เพราะ <input type="number"> ให้ค่าเป็นสตริง)
export const EMPTY_PROOF_FORM = Object.freeze({
  requireProof: false,
  proofKind: PROOF_KIND.ANY,
  minReceiptAmount: String(DEFAULT_MIN_AMOUNT),
})

// รางวัลที่มีอยู่ → ค่าในฟอร์ม (รางวัลเก่าที่ไม่มีฟิลด์ใหม่ได้ 'any' + 200 — เปิดแก้ไขแล้วบันทึกจะเติมฟิลด์ให้ชัดเจน)
export function proofFormFromReward(reward) {
  return {
    requireProof: !!reward?.requireProof,
    proofKind: resolveProofKind(reward?.proofKind),
    minReceiptAmount: String(resolveMinReceiptAmount(reward?.minReceiptAmount)),
  }
}

// ค่าในฟอร์ม → ฟิลด์ที่เขียนลง Firestore (เขียนครบทั้งสามฟิลด์ทุกครั้งที่บันทึก)
export function proofFieldsFromForm(form) {
  return {
    requireProof: !!form?.requireProof,
    proofKind: resolveProofKind(form?.proofKind),
    minReceiptAmount: resolveMinReceiptAmount(form?.minReceiptAmount),
  }
}
