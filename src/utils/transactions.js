export const APPROVAL_STATUS = {
  PENDING: 'รออนุมัติ',
  APPROVED: 'อนุมัติแล้ว',
  REJECTED: 'ปฏิเสธ',
}

export function isRejectedTx(t) {
  return t?.approval === APPROVAL_STATUS.REJECTED
}

export function isPendingRedemption(t) {
  return Boolean(t?.rewardId) && (t?.approval ?? APPROVAL_STATUS.PENDING) === APPROVAL_STATUS.PENDING
}

// ใช้สถานะอนุมัติเป็นหลักสำหรับรายการแลกรางวัล (รองรับข้อมูลเก่าที่ status ยังเป็น "สำเร็จ")
// และ fallback เป็น status สำหรับรายการปรับแต้มโดย Admin
export function getTxDisplayStatus(t) {
  if (t?.approval) return t.approval
  if (t?.rewardId) return APPROVAL_STATUS.PENDING
  return t?.status ?? ''
}

export function getTxStatusBadgeClass(t) {
  const label = getTxDisplayStatus(t)
  if (label === APPROVAL_STATUS.REJECTED || label === 'หักแต้ม') return 'badge-danger'
  if (label === APPROVAL_STATUS.PENDING || label === 'เพิ่มแต้ม') return 'badge-warn'
  return 'badge-success'
}

// ยอด "แต้มที่ใช้ไป" จากการแลกรางวัลจริง + รายการที่ admin บันทึกแทนให้ (ไม่นับรายการที่ถูกปฏิเสธ)
export function calcSpentPoints(list) {
  return list
    .filter(t => (t.rewardId || t.addedByAdmin) && !isRejectedTx(t))
    .reduce((sum, t) => sum + (t.pointsUsed ?? 0), 0)
}

// ยอดรวมสุทธิทุกรายการ (ไม่นับรายการที่ถูกปฏิเสธเพราะคืนแต้มไปแล้ว)
export function calcNetPoints(list) {
  return list
    .filter(t => !isRejectedTx(t))
    .reduce((sum, t) => sum + (t.pointsUsed ?? 0), 0)
}

export function toTxDate(createdAt) {
  if (!createdAt) return null
  if (typeof createdAt.toDate === 'function') return createdAt.toDate()
  if (createdAt instanceof Date) return createdAt
  return null
}

// แสดงวันที่ + เวลา (HH:mm) เพื่อให้แยกรายการซ้ำในวันเดียวกันได้
export function formatThaiDateTime(createdAt, { month = 'short' } = {}) {
  const dt = toTxDate(createdAt)
  if (!dt || Number.isNaN(dt.getTime())) return '-'
  const datePart = dt.toLocaleDateString('th-TH', { year: 'numeric', month, day: 'numeric' })
  const timePart = dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${datePart} · ${timePart} น.`
}
