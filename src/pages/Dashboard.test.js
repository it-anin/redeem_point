import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import { collection, getDocs, doc, onSnapshot, query, where } from 'firebase/firestore'
import Dashboard from './Dashboard'
import { redeemReward } from '../pointsDb'
import { resetServerClock } from '../serverClock'

// เส้นทางที่พนักงานทุกคนใช้: กด "แลกเลย!" → "ยืนยัน" → redeemReward (pointsDb) — ทดสอบการเดินสายของหน้าจอ (mock Firestore)
// ตรรกะหักแต้ม/ราคา/สต็อกจริงทดสอบที่ emulator-tests/run.mjs ด้วยโค้ดชุดเดียวกัน
const mockAuth = { profile: null, user: { email: 'alice@x' }, patchProfile: jest.fn() }
jest.mock('../firebase', () => ({ db: { fake: 'db' } }))
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), getDocs: jest.fn(), doc: jest.fn(), onSnapshot: jest.fn(), query: jest.fn(), where: jest.fn(),
}))
jest.mock('../pointsDb', () => ({ redeemReward: jest.fn() }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct

const SHIRT = { name: 'เสื้อ', pointCost: 300, stock: 5, unlimited: false, type: 'normal' }
let container, root
// settings/redeem ที่หน้านี้ฟังอยู่ (onSnapshot): settingsData = ค่าที่ส่งให้ตอนเริ่มฟัง, settingsListeners = ตัวรับค่าใหม่ตอนแอดมินบันทึก
let settingsData, settingsListeners
const settingsSnap = (data) => ({ exists: () => !!data, data: () => data })
beforeEach(() => {
  resetServerClock()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockAuth.profile = { name: 'Alice', points: 1000 }
  // CRA resetMocks ล้าง implementation ทุกเทสต์ → ตั้งใหม่ที่นี่
  collection.mockImplementation((db, name) => ({ __name: name }))
  query.mockImplementation((c) => c)
  where.mockImplementation(() => ({}))
  doc.mockImplementation((db, name, id) => ({ __name: name, id }))
  settingsData = { open: true, enabled: false } // เปิดแลกตลอด (ไม่ขึ้นกับเวลาที่รันเทสต์)
  settingsListeners = []
  onSnapshot.mockImplementation((ref, onNext) => {
    if (ref.__name !== 'settings') return () => {}
    settingsListeners.push(onNext)
    onNext(settingsSnap(settingsData))
    return () => { settingsListeners = settingsListeners.filter((fn) => fn !== onNext) }
  })
  getDocs.mockImplementation(async (q) => ({
    docs: q.__name === 'rewards' ? [{ id: 'r1', data: () => SHIRT }] : [],
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  resetServerClock()
  jest.useRealTimers()
})

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const render = async () => { await act(async () => { root.render(<Dashboard />) }); await flush() }
const text = () => container.textContent
const exact = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }); await flush() }
const rewardLoads = () => getDocs.mock.calls.filter(([q]) => q.__name === 'rewards').length

test('แลกสำเร็จ: เรียก redeemReward(db, { email, name, reward, proofUrl }) แล้วอัปเดตแต้มบนหน้าจอด้วยค่าที่ได้กลับมา', async () => {
  redeemReward.mockResolvedValue({ newPoints: 700, txId: 'tx1' })
  await render()
  await click(exact('แลกเลย!'))
  expect(text()).toContain('ยืนยันการแลก?')
  await click(exact('ยืนยัน'))

  expect(redeemReward).toHaveBeenCalledTimes(1)
  const [db, args] = redeemReward.mock.calls[0]
  expect(db).toEqual({ fake: 'db' })
  expect(args).toMatchObject({ email: 'alice@x', name: 'Alice', proofUrl: null })
  expect(args.reward).toMatchObject({ id: 'r1', name: 'เสื้อ', pointCost: 300 })
  expect(mockAuth.patchProfile).toHaveBeenCalledWith({ points: 700 })
  expect(text()).toContain('แลก "เสื้อ" สำเร็จ!')
  expect(text()).not.toContain('ยืนยันการแลก?')
})

test('แอดมินเพิ่งแก้ราคา (PRICE_CHANGED): ไม่หักแต้ม ปิดกล่องยืนยัน แจ้งข้อความ และโหลดรางวัลใหม่', async () => {
  redeemReward.mockRejectedValue(Object.assign(new Error('ราคารางวัลเพิ่งเปลี่ยน กรุณาดูราคาใหม่แล้วกดแลกอีกครั้ง'), { code: 'PRICE_CHANGED' }))
  await render()
  const before = rewardLoads()
  await click(exact('แลกเลย!'))
  await click(exact('ยืนยัน'))

  expect(mockAuth.patchProfile).not.toHaveBeenCalled()
  expect(text()).not.toContain('ยืนยันการแลก?')
  expect(text()).toContain('ราคารางวัลเพิ่งเปลี่ยน')
  expect(rewardLoads()).toBe(before + 1) // fetchRewards() ให้เห็นราคาล่าสุด
})

test('มีคนแลกตัดหน้า (ของหมดแล้ว): ปิดกล่องยืนยัน เด้ง popup "ไม่ทันจ้า" และไม่ขึ้นข้อความ error', async () => {
  redeemReward.mockRejectedValue(new Error('ของหมดแล้ว'))
  await render()
  await click(exact('แลกเลย!'))
  await click(exact('ยืนยัน'))

  expect(mockAuth.patchProfile).not.toHaveBeenCalled()
  expect(text()).toContain('ไม่ทันจ้า! มีคนตัดหน้า')
  expect(text()).not.toContain('⚠️')
})

test('error อื่น (เช่นแต้มไม่พอใน transaction): แสดงข้อความในกล่องยืนยัน ไม่ปิด และไม่อัปเดตแต้ม', async () => {
  redeemReward.mockRejectedValue(new Error('แต้มไม่พอ'))
  await render()
  await click(exact('แลกเลย!'))
  await click(exact('ยืนยัน'))

  expect(text()).toContain('ยืนยันการแลก?')
  expect(text()).toContain('⚠️ แต้มไม่พอ')
  expect(mockAuth.patchProfile).not.toHaveBeenCalled()
})

test('แต้มบนหน้าจอไม่พอ: กดแล้วเด้ง popup "แต้มไม่พอ!" และไม่เรียก redeemReward', async () => {
  mockAuth.profile = { name: 'Alice', points: 100 }
  await render()
  await click(exact('แต้มไม่พอ!'))
  expect(redeemReward).not.toHaveBeenCalled()
  expect(text()).not.toContain('ยืนยันการแลก?')
  expect(text()).toContain('แต้มไม่พอ!')
})

// ── ปุ่มเปลี่ยนตามเวลา / ตามที่แอดมินตั้ง โดยไม่ต้องรีเฟรช (ตรรกะเวลา: redeemWindow.test.js, useRedeemOpen.test.js) ──
const thai = (y, m, d, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, m - 1, d, h - 7, mi, s, ms)
const LOCK_15 = { open: true, enabled: true, hour: 15, minute: 0, dateY: 0, dateM: 0, dateD: 0 }
// แอดมินบันทึกค่าใหม่ลง settings/redeem → ตัวฟังของหน้านี้ได้รับค่า (เหมือน onSnapshot จริง)
const adminSets = (data) => act(async () => { settingsListeners.forEach((fn) => fn(settingsSnap(data))) })
// เทสต์ที่ใช้นาฬิกาปลอม: flush() แบบ setTimeout จริงใช้ไม่ได้ → ไล่ microtask แทน (mock ทั้งหมดเป็น promise ที่ resolve แล้ว)
const flushMicro = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
const renderAt = async (nowMs, cfg) => {
  jest.useFakeTimers()
  jest.setSystemTime(nowMs)
  settingsData = cfg
  await act(async () => { root.render(<Dashboard />) })
  await flushMicro()
}
const advance = (ms) => act(() => { jest.advanceTimersByTime(ms) })

test('แอดมินกด "ปิดการแลก" ขณะที่หน้านี้เปิดค้าง: ปุ่มเปลี่ยนเป็น "งดแลกชั่วคราว" เอง แล้ว "เปิดให้แลก" → กลับเป็น "แลกเลย!" (ไม่โหลดรางวัลใหม่)', async () => {
  await render()
  const loadsBefore = rewardLoads()
  expect(exact('แลกเลย!').disabled).toBe(false)

  await adminSets({ open: false, enabled: false })
  expect(exact('งดแลกชั่วคราว').disabled).toBe(true)
  expect(exact('แลกเลย!')).toBeUndefined()

  await adminSets({ open: true, enabled: false })
  expect(exact('แลกเลย!').disabled).toBe(false)
  expect(rewardLoads()).toBe(loadsBefore) // ปุ่มเปลี่ยนจากค่าสดอย่างเดียว ไม่ได้ยิงคิวรีรางวัลซ้ำ
})

test('ฟังการตั้งค่าตลอดที่อยู่ในหน้านี้ และเลิกฟังเมื่อออกจากหน้า (ไม่ทิ้ง listener ค้าง)', async () => {
  await render()
  expect(settingsListeners).toHaveLength(1)
  act(() => root.unmount())
  expect(settingsListeners).toHaveLength(0)
  root = createRoot(container) // afterEach จะ unmount อีกรอบ
})

test('แอดมินเลื่อนเวลาเปิดแลก / ปิดล็อกเวลา ขณะที่หน้านี้เปิดค้าง: ป้ายบนปุ่มเปลี่ยนตามทันที', async () => {
  await renderAt(thai(2026, 10, 12, 10, 0), LOCK_15)
  expect(exact('เปิดแลก 15:00 น.').disabled).toBe(true)

  await adminSets({ ...LOCK_15, hour: 16, minute: 30 })
  expect(exact('เปิดแลก 16:30 น.').disabled).toBe(true)
  expect(exact('เปิดแลก 15:00 น.')).toBeUndefined()

  await adminSets({ ...LOCK_15, enabled: false })
  expect(exact('แลกเลย!').disabled).toBe(false)
})

test('ถึงเวลาเปิดแลกพอดี: ปุ่มนับถอยหลัง "อีก 00:10" → "อีก 00:01" แล้วเปลี่ยนเป็น "แลกเลย!" เองทันที (ไม่รอรอบเช็ค 30 วิ ไม่ต้องรีเฟรช) แล้วกดแลกต่อได้', async () => {
  await renderAt(thai(2026, 10, 12, 14, 59, 50), LOCK_15)
  expect(exact('อีก 00:10').disabled).toBe(true)

  await advance(9999) // 14:59:59.999
  expect(exact('อีก 00:01').disabled).toBe(true)
  await advance(1)    // 15:00:00.000
  expect(exact('แลกเลย!').disabled).toBe(false)
  expect(rewardLoads()).toBe(1) // โหลดรางวัลแค่ตอนเปิดหน้า — ไม่ได้รีเฟรช

  await act(async () => { exact('แลกเลย!').dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await flushMicro()
  expect(text()).toContain('ยืนยันการแลก?')
})

test('ล็อกเวลาใช้เวลาไทย (UTC+7) เหมือน Firestore Rules: 08:00 UTC = 15:00 น. เปิดพอดี', async () => {
  await renderAt(Date.UTC(2026, 9, 12, 7, 59, 59, 0), LOCK_15)
  expect(exact('อีก 00:01').disabled).toBe(true)
  await advance(1000) // 08:00:00.000 UTC
  expect(exact('แลกเลย!').disabled).toBe(false)
})

test('นับถอยหลัง 15 นาที: ไล่จาก "เปิดแลก 15:00 น." → counting → soon (≤ 1 นาที) → final (≤ 10 วิ) → pop เป็น "แลกเลย!" และจางออกหลัง 650 ms', async () => {
  const card = () => container.querySelector('.reward-doodle')
  await renderAt(thai(2026, 10, 12, 14, 44, 59, 0), LOCK_15)
  expect(exact('เปิดแลก 15:00 น.').disabled).toBe(true)
  expect(card().dataset.countdown).toBeUndefined()
  expect(card().dataset.unlocked).toBeUndefined()

  await advance(1000) // 14:45:00.000 (เหลือ 15:00 พอดี)
  expect(exact('อีก 15:00').disabled).toBe(true)
  expect(card().dataset.countdown).toBe('counting')

  await advance(14 * 60 * 1000) // 14:59:00.000 (เหลือ 01:00 → soon)
  expect(exact('อีก 01:00').disabled).toBe(true)
  expect(card().dataset.countdown).toBe('soon')

  await advance(50 * 1000) // 14:59:50.000 (เหลือ 00:10 → final)
  expect(exact('อีก 00:10').disabled).toBe(true)
  expect(card().dataset.countdown).toBe('final')

  await advance(10 * 1000) // 15:00:00.000 → ปลดล็อก + เด้ง pop
  expect(exact('แลกเลย!').disabled).toBe(false)
  expect(card().dataset.countdown).toBeUndefined()
  expect(card().dataset.unlocked).toBe('true')

  await advance(650) // จบแอนิเมชัน pop
  expect(card().dataset.unlocked).toBeUndefined()
})

test('เปิดหน้ามาตอนเปิดแลกอยู่แล้ว: ไม่เล่นแอนิเมชัน pop และช่วงใกล้เที่ยงคืนไม่นับถอยหลัง', async () => {
  await renderAt(thai(2026, 10, 12, 23, 55, 0), LOCK_15)
  expect(exact('แลกเลย!').disabled).toBe(false)
  expect(container.querySelector('.reward-doodle').dataset.unlocked).toBeUndefined()
  expect(container.querySelector('.reward-doodle').dataset.countdown).toBeUndefined()
})

test('การ์ดที่แต้มไม่พอ: นับถอยหลังเหมือนกันก่อนเปิด แต่พอเปิดแล้วเปลี่ยนเป็น "แต้มไม่พอ!" โดยไม่เด้ง pop', async () => {
  mockAuth.profile = { name: 'Alice', points: 100 }
  await renderAt(thai(2026, 10, 12, 14, 59, 55), LOCK_15)
  expect(exact('อีก 00:05').disabled).toBe(true)

  await advance(5000) // 15:00:00.000
  expect(exact('แต้มไม่พอ!').disabled).toBe(false)
  expect(container.querySelector('.reward-doodle').dataset.unlocked).toBeUndefined()
})

test('ลำดับความสำคัญช่วงนับถอยหลัง: รออนุมัติ / หมดแล้ว / งดแลกชั่วคราว ยังมาก่อนตัวนับถอยหลัง และวันที่ผ่านมาแล้วยังแสดง "เปิดแลก DD/MM HH:MM น."', async () => {
  getDocs.mockImplementation(async (q) => {
    if (q.__name === 'rewards') {
      return {
        docs: [
          { id: 'r1', data: () => ({ ...SHIRT, name: 'เสื้อปกติ' }) },
          { id: 'r2', data: () => ({ ...SHIRT, name: 'ของหมด', stock: 0 }) },
          { id: 'r3', data: () => ({ ...SHIRT, name: 'รออนุมัติ' }) },
        ],
      }
    }
    return {
      docs: [{ id: 'tx1', data: () => ({ employeeId: 'alice@x', rewardId: 'r3', pointsUsed: 300, approval: 'รออนุมัติ' }) }],
    }
  })

  await renderAt(thai(2026, 10, 12, 14, 59, 50), LOCK_15)
  expect(exact('อีก 00:10').disabled).toBe(true)
  expect(exact('หมดแล้ว').disabled).toBe(false)
  expect(exact('รออนุมัติอยู่').disabled).toBe(true)

  // แอดมินกดปิดการแลกชั่วคราว → การ์ดที่นับถอยหลังเปลี่ยนเป็น "งดแลกชั่วคราว"
  await adminSets({ ...LOCK_15, open: false })
  expect(exact('งดแลกชั่วคราว').disabled).toBe(true)
  expect(exact('อีก 00:10')).toBeUndefined()

  // วันที่ผ่านมาแล้ว → แสดง "เปิดแลก DD/MM HH:MM น." ไม่นับถอยหลัง
  await adminSets({ ...LOCK_15, open: true, dateY: 2026, dateM: 10, dateD: 11 })
  expect(exact('เปิดแลก 11/10 15:00 น.').disabled).toBe(true)
})

test('ชดเชยเวลาเซิร์ฟเวอร์ใน Dashboard: ถ้านาฬิกาเครื่องเร็วกว่าเซิร์ฟเวอร์ 4 วิ จะยังไม่เปิดก่อนเวลาจริง', async () => {
  resetServerClock(-4000)
  await renderAt(thai(2026, 10, 12, 15, 0, 0), LOCK_15)
  expect(exact('อีก 00:04').disabled).toBe(true)

  await advance(4000)
  expect(exact('แลกเลย!').disabled).toBe(false)
})

test('กดยืนยันแล้วติด permission-denied จากเวลาเซิร์ฟเวอร์: ค้างกล่องยืนยันและแจ้งข้อความภาษาไทยให้กดซ้ำได้ทันที', async () => {
  redeemReward.mockRejectedValue(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }))
  await render()
  await click(exact('แลกเลย!'))
  await click(exact('ยืนยัน'))

  expect(text()).toContain('ยืนยันการแลก?')
  expect(text()).toContain('ยังไม่ถึงเวลาเปิดแลก กรุณากดยืนยันอีกครั้ง')
  expect(text()).not.toContain('Missing or insufficient permissions')
  expect(mockAuth.patchProfile).not.toHaveBeenCalled()
})

test('กดยืนยันแล้วติด permission-denied ขณะที่แอดมินปิดการแลก (open: false): แจ้ง "ขณะนี้งดแลกชั่วคราว กรุณาลองใหม่ภายหลัง"', async () => {
  redeemReward.mockRejectedValue(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }))
  await render()
  await click(exact('แลกเลย!'))
  await adminSets({ open: false, enabled: false })
  await click(exact('ยืนยัน'))

  expect(text()).toContain('ยืนยันการแลก?')
  expect(text()).toContain('ขณะนี้งดแลกชั่วคราว กรุณาลองใหม่ภายหลัง')
})
