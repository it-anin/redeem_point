import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  collection,
  query,
  doc,
  getDocs,
  getCountFromServer,
  onSnapshot,
  runTransaction,
  addDoc,
} from 'firebase/firestore'
import AdminHistory from './AdminHistory'
import AdminApprovals from './AdminApprovals'
import History from './History'
import Dashboard from './Dashboard'

const mockNavigate = jest.fn()
const mockPatchProfile = jest.fn()
let mockAuthState = {
  user: { email: 'ta@example.com' },
  profile: { name: 'ทวีรัช (ต๊ะ)', email: 'ta@example.com', points: 500, role: 'employee' },
  patchProfile: mockPatchProfile,
}

jest.mock('react-router-dom', () => ({
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
  useInRouterContext: () => true,
  useNavigate: () => mockNavigate,
}))

jest.mock('../firebase', () => ({ db: {} }))

jest.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuthState,
}))

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(),
  query: jest.fn(),
  orderBy: jest.fn(),
  where: jest.fn(),
  doc: jest.fn(),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  getCountFromServer: jest.fn(),
  onSnapshot: jest.fn(),
  runTransaction: jest.fn(),
  addDoc: jest.fn(),
}))

function makeSnap(items) {
  return {
    docs: items.map(({ id, ...data }) => ({
      id,
      data: () => data,
    })),
  }
}

describe('redemption approval, history, and duplicate protection', () => {
  let container
  let root
  const originalConfirm = window.confirm

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    window.confirm = jest.fn(() => true)
    mockNavigate.mockReset()
    mockPatchProfile.mockReset()
    collection.mockImplementation((db, name) => ({ __col: name }))
    query.mockImplementation((colRef) => colRef)
    doc.mockImplementation((a, b, c) => {
      if (a && a.__col) return { __col: a.__col, __id: 'generated-tx-id' }
      return { __col: b, __id: c }
    })
    getCountFromServer.mockResolvedValue({ data: () => ({ count: 0 }) })
    onSnapshot.mockImplementation((ref, onNext) => {
      if (ref.__col === 'settings') onNext({ exists: () => true, data: () => ({ open: true, enabled: false }) })
      return () => {}
    })
    addDoc.mockResolvedValue({ id: 'log-1' })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    window.confirm = originalConfirm
    jest.resetAllMocks()
  })

  it('shows 1 approved and 1 rejected in AdminHistory, excludes rejected from spent, and avoids double refund on delete', async () => {
    mockAuthState = {
      user: { email: 'hr@example.com' },
      profile: { name: 'HR Admin', email: 'hr@example.com', role: 'admin' },
      patchProfile: mockPatchProfile,
    }

    const txRows = [
      {
        id: 'tx-approved',
        employeeId: 'ta@example.com',
        employeeName: 'ทวีรัช (ต๊ะ)',
        rewardId: 'rw-1',
        rewardName: 'บัตรกำนัล 100 บาท',
        pointsUsed: 100,
        status: 'สำเร็จ',
        approval: 'อนุมัติแล้ว',
        createdAt: new Date(2026, 11, 9, 15, 1),
      },
      {
        id: 'tx-rejected',
        employeeId: 'ta@example.com',
        employeeName: 'ทวีรัช (ต๊ะ)',
        rewardId: 'rw-1',
        rewardName: 'บัตรกำนัล 100 บาท',
        pointsUsed: 100,
        status: 'สำเร็จ', // legacy doc where status stayed สำเร็จ
        approval: 'ปฏิเสธ',
        createdAt: new Date(2026, 11, 9, 15, 2),
      },
    ]

    getDocs.mockImplementation((ref) => {
      if (ref.__col === 'transactions') return Promise.resolve(makeSnap(txRows))
      if (ref.__col === 'auditLogs') return Promise.resolve(makeSnap([]))
      if (ref.__col === 'employees') return Promise.resolve(makeSnap([{ id: 'ta@example.com', name: 'ทวีรัช (ต๊ะ)', points: 400, role: 'employee' }]))
      return Promise.resolve(makeSnap([]))
    })

    await act(async () => root.render(<AdminHistory />))

    // Group header counts only the approved 100 points, not 200
    expect(container.textContent).toContain('ทวีรัช (ต๊ะ)')
    expect(container.textContent).toContain('⭐ แต้มที่ใช้ไป 100')
    expect(container.textContent).toContain('สุทธิตามประวัติ -100')

    // Expand group row
    const groupRow = container.querySelector('tbody tr')
    await act(async () => groupRow.click())

    const badges = Array.from(container.querySelectorAll('tbody .badge')).map(b => b.textContent)
    expect(badges).toEqual(['อนุมัติแล้ว', 'ปฏิเสธ'])
    expect(container.textContent).toContain('คืนแต้มแล้ว')

    // Opening Edit on the rejected row disables the points input
    const editButtons = Array.from(container.querySelectorAll('tbody button')).filter(b => b.textContent.includes('แก้ไข'))
    await act(async () => editButtons[1].click())
    const numberInput = container.querySelector('input[type="number"]')
    expect(numberInput.disabled).toBe(true)
    expect(container.textContent).toContain('ไม่สามารถแก้ไขแต้มได้')

    // Saving an edit on a rejected row does not modify employee points
    const editUpdates = []
    runTransaction.mockImplementationOnce(async (db, fn) => fn({
      get: jest.fn(async (ref) => {
        if (ref.__col === 'transactions') return { exists: () => true, data: () => txRows[1] }
        return { exists: () => true, data: () => ({ points: 400 }) }
      }),
      update: (ref, data) => editUpdates.push({ ref, data }),
    }))
    const saveBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'บันทึก')
    await act(async () => saveBtn.click())
    expect(editUpdates).toHaveLength(1)
    expect(editUpdates[0].ref).toEqual({ __col: 'transactions', __id: 'tx-rejected' })

    // Deleting the rejected row must NOT update employee points or reward stock
    const txUpdate = jest.fn()
    const txDelete = jest.fn()
    runTransaction.mockImplementationOnce(async (db, fn) => fn({
      get: jest.fn(async (ref) => {
        if (ref.__col === 'transactions') {
          return { exists: () => true, data: () => txRows[1] }
        }
        return { exists: () => true, data: () => ({ points: 400, stock: 5, unlimited: false }) }
      }),
      update: txUpdate,
      delete: txDelete,
    }))

    const deleteButtons = Array.from(container.querySelectorAll('tbody button')).filter(b => b.textContent.includes('ลบ'))
    await act(async () => deleteButtons[1].click())

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('ไม่คืนซ้ำ'))
    expect(txUpdate).not.toHaveBeenCalled()
    expect(txDelete).toHaveBeenCalledTimes(1)
  })

  it('excludes rejected redemptions from totalSpent in employee History page', async () => {
    mockAuthState = {
      user: { email: 'ta@example.com' },
      profile: { name: 'ทวีรัช (ต๊ะ)', email: 'ta@example.com', points: 400, role: 'employee' },
      patchProfile: mockPatchProfile,
    }

    getDocs.mockResolvedValue(makeSnap([
      { id: '1', employeeId: 'ta@example.com', rewardId: 'rw-1', rewardName: 'บัตรกาแฟ', pointsUsed: 100, status: 'สำเร็จ', approval: 'อนุมัติแล้ว', createdAt: new Date(2026, 11, 9, 15, 1) },
      { id: '2', employeeId: 'ta@example.com', rewardId: 'rw-1', rewardName: 'บัตรกาแฟ', pointsUsed: 100, status: 'สำเร็จ', approval: 'ปฏิเสธ', createdAt: new Date(2026, 11, 9, 15, 2) },
    ]))

    await act(async () => root.render(<History />))

    expect(container.querySelector('.stat-num').textContent).toBe('100')
    expect(container.textContent).toContain('ปฏิเสธ')
    expect(container.textContent).toContain('คืนแต้มแล้ว')
    expect(container.textContent).toContain('อนุมัติแล้ว')
  })

  it('AdminApprovals sets both approval and status on reject, skips unlimited stock, logs audit, and blocks stale approve', async () => {
    mockAuthState = {
      user: { email: 'hr@example.com' },
      profile: { name: 'HR Admin', email: 'hr@example.com', role: 'admin' },
      patchProfile: mockPatchProfile,
    }

    const pendingA = {
      id: 'tx-1',
      employeeId: 'ta@example.com',
      employeeName: 'ทวีรัช (ต๊ะ)',
      rewardId: 'rw-unlim',
      rewardName: 'วันหยุดพิเศษ',
      pointsUsed: 200,
      status: 'สำเร็จ',
      approval: 'รออนุมัติ',
      createdAt: new Date(2026, 11, 9, 15, 11),
    }
    const pendingB = {
      id: 'tx-2',
      employeeId: 'ta@example.com',
      employeeName: 'ทวีรัช (ต๊ะ)',
      rewardId: 'rw-unlim',
      rewardName: 'วันหยุดพิเศษ',
      pointsUsed: 200,
      status: 'สำเร็จ',
      approval: 'รออนุมัติ',
      createdAt: new Date(2026, 11, 9, 15, 10),
    }

    getDocs.mockResolvedValue(makeSnap([pendingA, pendingB]))

    await act(async () => root.render(<AdminApprovals />))
    expect(container.textContent).toContain('15:11 น.')

    // Test reject on unlimited reward (tx-1): refunds points, skips stock increment, updates both approval & status, writes audit log
    const updates = []
    runTransaction.mockImplementationOnce(async (db, fn) => fn({
      get: jest.fn(async (ref) => {
        if (ref.__col === 'transactions') return { exists: () => true, data: () => pendingA }
        if (ref.__col === 'employees') return { exists: () => true, data: () => ({ points: 300 }) }
        if (ref.__col === 'rewards') return { exists: () => true, data: () => ({ stock: null, unlimited: true }) }
        return { exists: () => false }
      }),
      update: (ref, data) => updates.push({ ref, data }),
    }))

    const rejectBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('ปฏิเสธ') && b.className.includes('btn-danger'))
    await act(async () => rejectBtn.click())

    expect(updates).toEqual([
      { ref: { __col: 'employees', __id: 'ta@example.com' }, data: { points: 500 } },
      { ref: { __col: 'transactions', __id: 'tx-1' }, data: { approval: 'ปฏิเสธ', status: 'ปฏิเสธ' } },
    ])
    expect(addDoc).toHaveBeenCalledWith(
      { __col: 'auditLogs' },
      expect.objectContaining({ action: 'ปฏิเสธ', txId: 'tx-1', by: 'HR Admin' })
    )

    // Test approving remaining stale row (tx-2) that another admin already rejected -> surfaces red alert instead of overwriting
    runTransaction.mockImplementationOnce(async (db, fn) => fn({
      get: jest.fn(async () => ({ exists: () => true, data: () => ({ ...pendingB, approval: 'ปฏิเสธ' }) })),
      update: jest.fn(),
    }))

    const approveBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent.includes('✅ อนุมัติ'))
    await act(async () => approveBtn.click())

    const alertEl = container.querySelector('[role="alert"]')
    expect(alertEl).not.toBeNull()
    expect(alertEl.textContent).toContain('ปฏิเสธไปแล้ว')
  })

  it('Dashboard disables pending reward, prevents duplicate redeem, and shows success popup on redeem', async () => {
    mockAuthState = {
      user: { email: 'ta@example.com' },
      profile: { name: 'ทวีรัช (ต๊ะ)', email: 'ta@example.com', points: 500, role: 'employee' },
      patchProfile: mockPatchProfile,
    }

    const rewardPending = { id: 'rw-pending', name: 'แก้วน้ำ', pointCost: 100, stock: 5, unlimited: false, type: 'normal' }
    const rewardReady = { id: 'rw-ready', name: 'บัตรกาแฟ 100 บาท', pointCost: 150, stock: 3, unlimited: false, type: 'normal' }

    getDocs.mockImplementation((ref) => {
      if (ref.__col === 'rewards') return Promise.resolve(makeSnap([rewardPending, rewardReady]))
      if (ref.__col === 'transactions') {
        return Promise.resolve(makeSnap([
          { id: 'tx-p', employeeId: 'ta@example.com', rewardId: 'rw-pending', rewardName: 'แก้วน้ำ', pointsUsed: 100, approval: 'รออนุมัติ' },
        ]))
      }
      return Promise.resolve(makeSnap([]))
    })

    await act(async () => root.render(<Dashboard />))

    const buttons = Array.from(container.querySelectorAll('.reward-doodle__redeem'))
    expect(buttons[0].disabled).toBe(true)
    expect(buttons[0].textContent).toContain('รออนุมัติอยู่')
    expect(buttons[1].disabled).toBe(false)
    expect(buttons[1].textContent).toContain('แลกเลย!')

    // Open confirm modal for ready reward
    await act(async () => buttons[1].click())
    expect(container.textContent).toContain('ยืนยันการแลก?')

    // Execute successful atomic redeem
    runTransaction.mockImplementationOnce(async (db, fn) => fn({
      get: jest.fn(async (ref) => {
        if (ref.__col === 'employees') return { exists: () => true, data: () => ({ points: 500 }) }
        if (ref.__col === 'rewards') return { exists: () => true, data: () => ({ name: 'บัตรกาแฟ 100 บาท', pointCost: 150, stock: 3, unlimited: false }) }
        return { exists: () => false }
      }),
      update: jest.fn(),
      set: jest.fn(),
    }))

    const confirmBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'ยืนยัน')
    await act(async () => confirmBtn.click())

    // Redeem success popup appears with reward name, points used, remaining points, and HR notice
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toContain('แลกรางวัลสำเร็จ!')
    expect(dialog.textContent).toContain('บัตรกาแฟ 100 บาท')
    expect(dialog.textContent).toContain('-150 แต้ม')
    expect(dialog.textContent).toContain('350 แต้ม')
    expect(dialog.textContent).toContain('รอ HR อนุมัติ')
    expect(mockPatchProfile).toHaveBeenCalledWith({ points: 350 })

    // Card button immediately switches to disabled "รออนุมัติอยู่"
    const updatedButtons = Array.from(container.querySelectorAll('.reward-doodle__redeem'))
    expect(updatedButtons[1].disabled).toBe(true)
    expect(updatedButtons[1].textContent).toContain('รออนุมัติอยู่')

    // Clicking "ดูประวัติการแลก" navigates to /history
    const historyBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent.includes('ดูประวัติการแลก'))
    await act(async () => historyBtn.click())
    expect(mockNavigate).toHaveBeenCalledWith('/history')
  })

  it('Dashboard blocks duplicate confirm via synchronous double-tap lock and Firestore re-check', async () => {
    mockAuthState = {
      user: { email: 'ta@example.com' },
      profile: { name: 'ทวีรัช (ต๊ะ)', email: 'ta@example.com', points: 500, role: 'employee' },
      patchProfile: mockPatchProfile,
    }

    const reward = { id: 'rw-dup', name: 'บัตรกำนัล 200', pointCost: 200, stock: 5, unlimited: false, type: 'normal' }

    // Initial load: no pending items; re-check during confirmRedeem: another tab already created a pending tx!
    let txCalls = 0
    getDocs.mockImplementation((ref) => {
      if (ref.__col === 'rewards') return Promise.resolve(makeSnap([reward]))
      if (ref.__col === 'transactions') {
        txCalls += 1
        if (txCalls === 1) return Promise.resolve(makeSnap([]))
        return Promise.resolve(makeSnap([
          { id: 'tx-other-tab', employeeId: 'ta@example.com', rewardId: 'rw-dup', rewardName: 'บัตรกำนัล 200', pointsUsed: 200, approval: 'รออนุมัติ' },
        ]))
      }
      return Promise.resolve(makeSnap([]))
    })

    await act(async () => root.render(<Dashboard />))

    const cardBtn = container.querySelector('.reward-doodle__redeem')
    await act(async () => cardBtn.click())

    const confirmBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'ยืนยัน')
    // Fire two rapid clicks back-to-back before awaiting
    await act(async () => {
      confirmBtn.click()
      confirmBtn.click()
    })

    // Only one re-check query ran (double-tap blocked synchronously) and runTransaction was never called
    expect(txCalls).toBe(2)
    expect(runTransaction).not.toHaveBeenCalled()
    expect(container.textContent).toContain('คุณมีรายการแลกรางวัลนี้รออนุมัติอยู่แล้ว')
  })
})
