import {
  APPROVAL_STATUS,
  isRejectedTx,
  isPendingRedemption,
  getTxDisplayStatus,
  getTxStatusBadgeClass,
  calcSpentPoints,
  calcNetPoints,
  formatThaiDateTime,
} from './transactions'

describe('transaction helpers', () => {
  it('resolves approval status ahead of legacy status field', () => {
    const legacyRejected = { rewardId: 'rw1', status: 'สำเร็จ', approval: APPROVAL_STATUS.REJECTED }
    const approved = { rewardId: 'rw1', status: 'สำเร็จ', approval: APPROVAL_STATUS.APPROVED }
    const pending = { rewardId: 'rw1', status: 'สำเร็จ', approval: APPROVAL_STATUS.PENDING }
    const legacyNoApproval = { rewardId: 'rw1', status: 'สำเร็จ' }
    const adminAdd = { rewardId: null, status: 'เพิ่มแต้ม' }

    expect(getTxDisplayStatus(legacyRejected)).toBe('ปฏิเสธ')
    expect(getTxStatusBadgeClass(legacyRejected)).toBe('badge-danger')
    expect(isRejectedTx(legacyRejected)).toBe(true)

    expect(getTxDisplayStatus(approved)).toBe('อนุมัติแล้ว')
    expect(getTxStatusBadgeClass(approved)).toBe('badge-success')

    expect(getTxDisplayStatus(pending)).toBe('รออนุมัติ')
    expect(getTxStatusBadgeClass(pending)).toBe('badge-warn')
    expect(isPendingRedemption(pending)).toBe(true)

    expect(getTxDisplayStatus(legacyNoApproval)).toBe('รออนุมัติ')
    expect(isPendingRedemption(legacyNoApproval)).toBe(true)

    expect(getTxDisplayStatus(adminAdd)).toBe('เพิ่มแต้ม')
    expect(getTxStatusBadgeClass(adminAdd)).toBe('badge-warn')
    expect(isPendingRedemption(adminAdd)).toBe(false)
  })

  it('excludes rejected redemptions from spent and net point totals', () => {
    const rows = [
      { id: '1', rewardId: 'rw1', pointsUsed: 100, status: 'สำเร็จ', approval: 'อนุมัติแล้ว' },
      { id: '2', rewardId: 'rw1', pointsUsed: 100, status: 'สำเร็จ', approval: 'ปฏิเสธ' },
      { id: '3', rewardId: 'rw2', pointsUsed: 50, status: 'สำเร็จ', approval: 'รออนุมัติ' },
      { id: '4', rewardId: null, addedByAdmin: true, pointsUsed: 30, status: 'สำเร็จ', approval: 'อนุมัติแล้ว' },
      { id: '5', rewardId: null, pointsUsed: -500, status: 'เพิ่มแต้ม' },
    ]

    expect(calcSpentPoints(rows)).toBe(180)
    expect(calcNetPoints(rows)).toBe(-320)
  })

  it('formats date and time for Firestore timestamps and native Dates', () => {
    const dt = new Date(2026, 11, 9, 15, 5)
    expect(formatThaiDateTime({ toDate: () => dt })).toContain('15:05 น.')
    expect(formatThaiDateTime(dt)).toContain('15:05 น.')
    expect(formatThaiDateTime(null)).toBe('-')
  })
})
