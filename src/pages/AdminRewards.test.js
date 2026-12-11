import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import AdminRewards from './AdminRewards'
import { resetStore, seed, read, list } from '../testUtils/fakeFirestore'

// ฟอร์มรางวัลฝั่งแอดมิน — ส่วน "ชนิดหลักฐาน" (รูปอะไรก็ได้ / ใบเสร็จค่าอาหาร + ยอดขั้นต่ำ)
// หน้าจอจริง + Firestore จำลองในหน่วยความจำ (testUtils/fakeFirestore.js); ตรรกะแปลงค่าอยู่ที่ rewardProof.js (มีเทสต์แยก)
jest.mock('../firebase', () => ({ auth: {}, db: { fake: 'db' } }))
jest.mock('firebase/firestore', () => require('../testUtils/fakeFirestore'))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct
const mounts = []

beforeEach(() => {
  resetStore()
  window.HTMLElement.prototype.scrollIntoView = jest.fn() // หน้านี้เลื่อนไปที่ฟอร์มตอนกดเพิ่ม/แก้ไข (jsdom ไม่มี)
})
afterEach(() => {
  mounts.splice(0).forEach((m) => { act(() => m.root.unmount()); m.container.remove() })
})

const flush = async () => { for (let i = 0; i < 10; i += 1) await act(async () => { await Promise.resolve() }) }
async function mountAdmin() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const m = { container, root }
  mounts.push(m)
  await act(async () => { root.render(<AdminRewards />) })
  await flush()
  return m
}

const button = (m, label) => [...m.container.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }); await flush() }
const labelOf = (m, text) => [...m.container.querySelectorAll('label')].find((l) => l.textContent.includes(text))
// ช่องในฟอร์มอยู่ใน <div> เดียวกับป้าย
const fieldOf = (m, text, selector) => labelOf(m, text)?.parentElement.querySelector(selector)
const setInput = async (el, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const setSelect = async (el, value) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const proofCheckbox = (m) => labelOf(m, 'ต้องแนบรูปหลักฐานตอนแลก').querySelector('input')
const kindSelect = (m) => fieldOf(m, 'ชนิดหลักฐาน', 'select')
const minInput = (m) => fieldOf(m, 'ยอดใบเสร็จขั้นต่ำ', 'input')

// เปิดฟอร์ม "เพิ่มรางวัล" แล้วกรอกช่องบังคับ
async function openNewRewardForm(m) {
  await click(button(m, '+ เพิ่มรางวัล'))
  await setInput(fieldOf(m, 'ชื่อรางวัล', 'input'), 'ค่าอาหาร')
  await setInput(fieldOf(m, 'แต้มที่ใช้แลก', 'input'), '300')
  await setInput(fieldOf(m, 'จำนวนในคลัง', 'input'), '10')
}
const save = (m) => click(button(m, '💾 บันทึก'))
const savedReward = () => {
  const all = list('rewards')
  expect(all).toHaveLength(1)
  return all[0]
}

describe('ฟอร์มรางวัล — ชนิดหลักฐาน', () => {
  test('ช่อง "ชนิดหลักฐาน" โผล่เมื่อติ๊ก "ต้องแนบรูปหลักฐาน" เท่านั้น; ช่องยอดขั้นต่ำโผล่เมื่อเลือก "ใบเสร็จค่าอาหาร" (ค่าเริ่มต้น 200)', async () => {
    const m = await mountAdmin()
    await click(button(m, '+ เพิ่มรางวัล'))
    expect(proofCheckbox(m).checked).toBe(false)
    expect(kindSelect(m)).toBeUndefined()
    expect(minInput(m)).toBeUndefined()

    await click(proofCheckbox(m))
    expect(proofCheckbox(m).checked).toBe(true)
    expect(kindSelect(m).value).toBe('any') // ค่าเริ่มต้น = พฤติกรรมเดิม (รูปอะไรก็ได้)
    expect([...kindSelect(m).options].map((o) => [o.value, o.textContent])).toEqual([
      ['any', '🖼️ รูปอะไรก็ได้'],
      ['foodReceipt', '🧾 ใบเสร็จค่าอาหาร (ตรวจอัตโนมัติ)'],
    ])
    expect(minInput(m)).toBeUndefined() // รูปอะไรก็ได้ ไม่มีเรื่องยอด
    expect(m.container.textContent).not.toContain('ไม่ได้ตรวจว่าเป็นค่าอาหารจริง') // คำเตือนเรื่องด่านตรวจใบเสร็จ ไม่เกี่ยวกับรูปอะไรก็ได้

    await setSelect(kindSelect(m), 'foodReceipt')
    expect(minInput(m).value).toBe('200')
    expect(minInput(m).required).toBe(true)
    expect(m.container.textContent).toContain('ไม่ได้ตรวจว่าเป็นค่าอาหารจริง') // เตือนแอดมินว่าด่านนี้ไม่ใช่ตัวตัดสินสุดท้าย

    // กติกาของช่องยอด (ตัวตรวจของเบราว์เซอร์ตอนกดบันทึก): ต่ำกว่า 1 ไม่ได้, มีสตางค์ได้, ว่างไม่ได้
    await setInput(minInput(m), '150.50')
    expect(minInput(m).validity.valid).toBe(true)
    await setInput(minInput(m), '0')
    expect(minInput(m).validity.valid).toBe(false)
    await setInput(minInput(m), '')
    expect(minInput(m).validity.valid).toBe(false)

    await click(proofCheckbox(m)) // ติ๊กออก → ช่องหายหมด
    expect(kindSelect(m)).toBeUndefined()
    expect(minInput(m)).toBeUndefined()
  })

  test('เพิ่มรางวัลแบบ "ใบเสร็จค่าอาหาร" ยอด 300 → เอกสารมี requireProof/proofKind/minReceiptAmount ครบ (ยอดเป็นตัวเลข)', async () => {
    const m = await mountAdmin()
    await openNewRewardForm(m)
    await click(proofCheckbox(m))
    await setSelect(kindSelect(m), 'foodReceipt')
    await setInput(minInput(m), '300')
    await save(m)
    const r = savedReward()
    expect(r).toMatchObject({ name: 'ค่าอาหาร', pointCost: 300, requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 })
    expect(typeof r.minReceiptAmount).toBe('number')
  })

  test('เพิ่มรางวัลแบบ "รูปอะไรก็ได้" → proofKind "any" และเขียนฟิลด์ใหม่ครบ (ยอด 200 เป็นค่าเริ่มต้น ไม่ถูกใช้)', async () => {
    const m = await mountAdmin()
    await openNewRewardForm(m)
    await click(proofCheckbox(m))
    await save(m)
    expect(savedReward()).toMatchObject({ requireProof: true, proofKind: 'any', minReceiptAmount: 200 })
  })

  test('เพิ่มรางวัลที่ไม่ต้องแนบรูป → requireProof false (พฤติกรรมเดิม)', async () => {
    const m = await mountAdmin()
    await openNewRewardForm(m)
    await save(m)
    expect(savedReward()).toMatchObject({ requireProof: false, proofKind: 'any', minReceiptAmount: 200 })
  })

  test('รางวัลเดิมที่ยังไม่มีฟิลด์ใหม่: เปิดแก้ไขเห็น "รูปอะไรก็ได้" และบันทึกแล้วความหมายไม่เปลี่ยน (ได้ฟิลด์ครบ)', async () => {
    seed('rewards/old1', { name: 'กาแฟ', pointCost: 100, stock: 5, unlimited: false, type: 'normal', requireProof: true })
    const m = await mountAdmin()
    await click(button(m, '✏️ แก้ไข'))
    expect(proofCheckbox(m).checked).toBe(true)
    expect(kindSelect(m).value).toBe('any')
    await save(m)
    expect(read('rewards/old1')).toMatchObject({ name: 'กาแฟ', requireProof: true, proofKind: 'any', minReceiptAmount: 200 })
  })

  test('เปิดแก้ไขรางวัลค่าอาหารเห็นค่าที่เก็บไว้ (ชนิด + ยอด) และบันทึกทันทีไม่ทำให้ค่าเปลี่ยน', async () => {
    seed('rewards/f1', { name: 'ค่าอาหาร', pointCost: 300, stock: 5, unlimited: false, type: 'normal', requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 350 })
    const m = await mountAdmin()
    await click(button(m, '✏️ แก้ไข'))
    expect(kindSelect(m).value).toBe('foodReceipt')
    expect(minInput(m).value).toBe('350')
    await save(m)
    expect(read('rewards/f1')).toMatchObject({ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 350 })
  })

  test('กดแก้ไขรางวัลอื่นขณะที่ฟอร์มยังเปิดค้าง: ช่องชนิด/ยอดต้องตามรางวัลล่าสุดที่เลือก (ไม่ค้างค่าของรางวัลก่อนหน้า)', async () => {
    const base = { pointCost: 300, stock: 5, unlimited: false, type: 'normal', requireProof: true }
    seed('rewards/a', { ...base, name: 'รางวัลเอ', proofKind: 'foodReceipt', minReceiptAmount: 350 })
    seed('rewards/b', { ...base, name: 'รางวัลบี', proofKind: 'any' })
    seed('rewards/c', { ...base, name: 'รางวัลซี', proofKind: 'foodReceipt', minReceiptAmount: 500 })
    const m = await mountAdmin()
    const editFor = (name) => {
      let el = [...m.container.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === name)
      while (el && ![...el.querySelectorAll('button')].some((b) => b.textContent.trim() === '✏️ แก้ไข')) el = el.parentElement
      return [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === '✏️ แก้ไข')
    }

    await click(editFor('รางวัลเอ'))
    expect(kindSelect(m).value).toBe('foodReceipt')
    expect(minInput(m).value).toBe('350')

    await click(editFor('รางวัลซี')) // ไม่ปิดฟอร์ม กดแก้ไขอันอื่นต่อเลย (ช่องยอดยังค้างอยู่บนหน้าจอ ต้องเปลี่ยนค่าตาม)
    expect(kindSelect(m).value).toBe('foodReceipt')
    expect(minInput(m).value).toBe('500')

    await click(editFor('รางวัลบี'))
    expect(kindSelect(m).value).toBe('any')
    expect(minInput(m)).toBeUndefined()

    await click(editFor('รางวัลซี'))
    expect(kindSelect(m).value).toBe('foodReceipt')
    expect(minInput(m).value).toBe('500')

    await save(m) // บันทึกแล้วต้องลงที่รางวัลซี ด้วยค่าที่เห็นบนหน้าจอ
    expect(read('rewards/c')).toMatchObject({ proofKind: 'foodReceipt', minReceiptAmount: 500 })
    expect(read('rewards/a')).toMatchObject({ minReceiptAmount: 350 })
  })

  test('สวิตช์ปิดฉุกเฉิน: สลับ "ใบเสร็จค่าอาหาร" กลับเป็น "รูปอะไรก็ได้" แล้วบันทึก → ด่านหายทันที (ยังต้องแนบรูป)', async () => {
    seed('rewards/f1', { name: 'ค่าอาหาร', pointCost: 300, stock: 5, unlimited: false, type: 'normal', requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 })
    const m = await mountAdmin()
    await click(button(m, '✏️ แก้ไข'))
    await setSelect(kindSelect(m), 'any')
    await save(m)
    expect(read('rewards/f1')).toMatchObject({ requireProof: true, proofKind: 'any' })
  })

  test('ติ๊ก "ต้องแนบรูปหลักฐาน" ออกจากรางวัลค่าอาหาร → requireProof false', async () => {
    seed('rewards/f1', { name: 'ค่าอาหาร', pointCost: 300, stock: 5, unlimited: false, type: 'normal', requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 })
    const m = await mountAdmin()
    await click(button(m, '✏️ แก้ไข'))
    await click(proofCheckbox(m))
    await save(m)
    expect(read('rewards/f1').requireProof).toBe(false)
  })
})

describe('การ์ดรางวัล — ป้ายสถานะด่านตรวจใบเสร็จ', () => {
  const base = { pointCost: 300, stock: 5, unlimited: false, type: 'normal' }

  test('โชว์ป้ายเฉพาะรางวัลที่เปิดด่านตรวจใบเสร็จอยู่จริง (พร้อมยอดขั้นต่ำ)', async () => {
    seed('rewards/a', { ...base, name: 'รางวัล-ค่าอาหาร', requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 1500 })
    seed('rewards/b', { ...base, name: 'รางวัล-ค่าอาหาร-ไม่ระบุยอด', requireProof: true, proofKind: 'foodReceipt' })
    seed('rewards/c', { ...base, name: 'รางวัล-รูปอะไรก็ได้', requireProof: true, proofKind: 'any' })
    seed('rewards/d', { ...base, name: 'รางวัล-เดิม', requireProof: true })
    seed('rewards/e', { ...base, name: 'รางวัล-ไม่ต้องแนบ', requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: 999 })
    const m = await mountAdmin()
    const tags = [...m.container.querySelectorAll('div')].filter((d) => d.children.length === 0 && d.textContent.startsWith('🧾 ตรวจใบเสร็จอัตโนมัติ'))
    expect(tags.map((t) => t.textContent).sort()).toEqual([
      '🧾 ตรวจใบเสร็จอัตโนมัติ · ยอดสุทธิ ≥ 1,500 บาท',
      '🧾 ตรวจใบเสร็จอัตโนมัติ · ยอดสุทธิ ≥ 200 บาท',
    ])
  })
})
