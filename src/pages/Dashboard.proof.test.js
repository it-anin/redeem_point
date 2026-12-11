import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import { collection, getDocs, doc, onSnapshot, query, where } from 'firebase/firestore'
import Dashboard from './Dashboard'
import { redeemReward } from '../pointsDb'
import { checkFoodReceipt, preloadReceiptChecker, releaseReceiptChecker } from '../receiptOcr'
import { CHECK } from '../foodReceipt'

// กล่องยืนยันการแลก — ส่วนแนบรูปหลักฐาน และด่านตรวจใบเสร็จ (รางวัลที่แอดมินตั้ง "ชนิดหลักฐาน = ใบเสร็จค่าอาหาร")
// หน้าจอ + ข้อความผลตรวจจริง (foodReceipt.js / rewardProof.js) · จำลองเฉพาะตัวอ่านรูป (receiptOcr), Firestore, pointsDb และ Cloudinary (fetch)
// ตรรกะอ่านใบเสร็จ/กติกา: foodReceipt.test.js · ตัวห่อ OCR: receiptOcr.test.js · เส้นทางแลกทั่วไป: Dashboard.test.js
const mockAuth = { profile: null, user: { email: 'alice@x' }, patchProfile: jest.fn() }
jest.mock('../firebase', () => ({ db: { fake: 'db' } }))
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), getDocs: jest.fn(), doc: jest.fn(), onSnapshot: jest.fn(), query: jest.fn(), where: jest.fn(),
}))
jest.mock('../pointsDb', () => ({ redeemReward: jest.fn() }))
jest.mock('../receiptOcr', () => ({
  PHASE: { LOADING: 'loading', READING: 'reading' },
  checkFoodReceipt: jest.fn(),
  preloadReceiptChecker: jest.fn(),
  releaseReceiptChecker: jest.fn(),
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct

const BASE = { name: 'ค่าอาหาร', pointCost: 300, stock: 5, unlimited: false, type: 'normal' }
const FOOD = { ...BASE, requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 200 }

let container, root
let rewardsData // รางวัลที่ getDocs คืนให้หน้านี้
let realFetch
const realEnv = {}
const CLOUD_ENV = ['REACT_APP_CLOUDINARY_CLOUD_NAME', 'REACT_APP_CLOUDINARY_UPLOAD_PRESET']
const useReward = (reward) => { rewardsData = [{ id: 'r1', data: () => reward }] }

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockAuth.profile = { name: 'Alice', points: 1000 }
  // CRA resetMocks ล้าง implementation ทุกเทสต์ → ตั้งใหม่ที่นี่
  collection.mockImplementation((db, name) => ({ __name: name }))
  query.mockImplementation((c) => c)
  where.mockImplementation(() => ({}))
  doc.mockImplementation((db, name, id) => ({ __name: name, id }))
  onSnapshot.mockImplementation((ref, onNext) => {
    onNext({ exists: () => true, data: () => ({ open: true, enabled: false }) }) // เปิดแลกตลอด (ไม่ขึ้นกับเวลาที่รันเทสต์)
    return () => {}
  })
  useReward(FOOD)
  getDocs.mockImplementation(async (q) => ({ docs: q.__name === 'rewards' ? rewardsData : [] }))
  redeemReward.mockResolvedValue({ newPoints: 700, txId: 'tx1' })

  // Cloudinary: ดู uploadToCloudinary ใน Dashboard.jsx
  CLOUD_ENV.forEach((k) => { realEnv[k] = process.env[k] })
  process.env.REACT_APP_CLOUDINARY_CLOUD_NAME = 'demo-cloud'
  process.env.REACT_APP_CLOUDINARY_UPLOAD_PRESET = 'demo-preset'
  realFetch = global.fetch
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ secure_url: 'https://cdn.test/proof.jpg' }) })

  // jsdom ไม่มี object URL
  let n = 0
  URL.createObjectURL = jest.fn(() => `blob:preview-${(n += 1)}`)
  URL.revokeObjectURL = jest.fn()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  jest.useRealTimers()
  global.fetch = realFetch
  CLOUD_ENV.forEach((k) => { if (realEnv[k] === undefined) delete process.env[k]; else process.env[k] = realEnv[k] })
  delete URL.createObjectURL
  delete URL.revokeObjectURL
})

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const render = async () => { await act(async () => { root.render(<Dashboard />) }); await flush() }
const text = () => container.textContent
const exact = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }); await flush() }
const statusBox = () => container.querySelector('[role="status"]')
const fileInput = () => container.querySelector('input[type="file"]')
const preview = () => container.querySelector('img[alt="หลักฐาน"]')
const imageFile = (name = 'receipt.jpg') => new File(['pixels'], name, { type: 'image/jpeg' })

const openModal = async () => { await render(); await click(exact('แลกเลย!')) }
const chooseFile = async (file) => {
  Object.defineProperty(fileInput(), 'files', { value: file ? [file] : [], configurable: true })
  await act(async () => { fileInput().dispatchEvent(new Event('change', { bubbles: true })) })
  await flush()
}
// ปิดกล่องด้วยปุ่ม "ยกเลิก" (กล่องหายหลังอนิเมชัน 280 ms)
const cancelModal = async () => {
  await click(exact('ยกเลิก'))
  await act(async () => { await new Promise((r) => setTimeout(r, 320)) })
}

// ตัวอ่านรูปจำลอง
const result = (status, extra = {}) => ({ status, amount: null, minAmount: 200, label: null, reason: null, ms: 900, ...extra })
const OK = (amount = 250) => result(CHECK.OK, { amount, label: 'รวมสุทธิ' })
const LOW = (amount = 150, minAmount = 200) => result(CHECK.LOW, { amount, minAmount, label: 'รวมสุทธิ' })
// ทุกครั้งที่ถูกเรียกจะได้ "คำตอบที่ยังไม่มา" — เทสต์สั่งให้คำตอบมาเมื่อไรก็ได้ (คุมลำดับผลที่กลับมา)
let calls
const manualChecks = () => {
  calls = []
  checkFoodReceipt.mockImplementation((file, opts) => new Promise((resolve) => { calls.push({ file, opts, resolve }) }))
}
const answer = (i, value) => act(async () => { calls[i].resolve(value) })
const answerAll = async (i, value) => { await answer(i, value); await flush() }

describe('รางวัลที่ตั้งเป็น "ใบเสร็จค่าอาหาร"', () => {
  test('เปิดกล่องยืนยัน → เริ่มโหลดตัวตรวจรอไว้ (ก่อนหน้านั้นไม่) + แสดงกติกาก่อนเลือกรูป; ยังไม่เลือกรูปปุ่มยืนยันกดได้ (ไว้ขึ้นข้อความให้แนบรูป)', async () => {
    await render()
    expect(preloadReceiptChecker).not.toHaveBeenCalled()
    await click(exact('แลกเลย!'))

    expect(preloadReceiptChecker).toHaveBeenCalledTimes(1)
    expect(text()).toContain('📎 แนบใบเสร็จ สลิป หรือแคปออเดอร์ *')
    expect(text()).toContain('ยอดสุทธิตั้งแต่ 200 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ')
    expect(fileInput().accept).toBe('image/*') // รับเฉพาะรูป (ไม่รับ PDF)
    expect(statusBox()).toBeNull()
    expect(checkFoodReceipt).not.toHaveBeenCalled()
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('ยังไม่เลือกรูปแล้วกดยืนยัน: ขึ้น "กรุณาแนบรูปหลักฐาน" ไม่ตรวจ ไม่อัปโหลด ไม่แลก', async () => {
    await openModal()
    await click(exact('ยืนยัน'))
    expect(text()).toContain('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
    expect(checkFoodReceipt).not.toHaveBeenCalled()
    expect(global.fetch).not.toHaveBeenCalled()
    expect(redeemReward).not.toHaveBeenCalled()
  })

  test.each([
    [350, '350'],
    [1500, '1,500'],
    [149.5, '149.50'],
    [undefined, '200'], // รางวัลที่ไม่มีฟิลด์ยอด → 200 (ไม่ใช่ 0 = ผ่านทุกใบ)
    [null, '200'],
    ['', '200'],
    [0, '200'],
    ['abc', '200'],
  ])('ยอดขั้นต่ำมาจากรางวัล: minReceiptAmount %p → กติกาโชว์ %s บาท และส่งเกณฑ์เดียวกันให้ตัวตรวจ', async (configured, shown) => {
    useReward({ ...FOOD, minReceiptAmount: configured })
    manualChecks()
    await openModal()
    expect(text()).toContain(`ยอดสุทธิตั้งแต่ ${shown} บาท`)

    const file = imageFile()
    await chooseFile(file)
    expect(checkFoodReceipt).toHaveBeenCalledTimes(1)
    expect(calls[0].file).toBe(file)
    expect(calls[0].opts.minAmount).toBe(Number(shown.replace(/,/g, '')))
    expect(typeof calls[0].opts.onPhase).toBe('function')
  })

  test('เลือกรูป: ขึ้น "กำลังตรวจรูป…" และปุ่มยืนยันปิดอยู่; ผ่านแล้วขึ้นยอดที่อ่านได้และปุ่มเปิด', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())

    expect(statusBox().textContent).toContain('กำลังตรวจรูป…')
    expect(statusBox().querySelector('.spinner')).not.toBeNull() // วงกลมหมุนบอกว่ากำลังทำงาน
    expect(exact('ยืนยัน').disabled).toBe(true)

    await answerAll(0, OK(250))
    expect(statusBox().textContent).toContain('อ่านยอดได้ 250.00 บาท ✓')
    expect(statusBox().textContent).not.toContain('กำลังตรวจรูป')
    expect(statusBox().querySelector('.spinner')).toBeNull()
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('ตรวจก่อนอัปโหลดเสมอ: ระหว่างตรวจ/ไม่ผ่านไม่แตะ Cloudinary; ผ่านแล้วอัปโหลด "รูปต้นฉบับ" แล้วแลกพร้อม proofUrl', async () => {
    manualChecks()
    await openModal()
    const file = imageFile('original.jpg')
    await chooseFile(file)
    expect(global.fetch).not.toHaveBeenCalled() // ยังตรวจไม่เสร็จ

    await answerAll(0, LOW(150))
    expect(global.fetch).not.toHaveBeenCalled() // ไม่ผ่าน

    const better = imageFile('better.jpg')
    await chooseFile(better)
    await answerAll(1, OK(320))
    expect(global.fetch).not.toHaveBeenCalled() // ผ่านแล้วแต่ยังไม่กดยืนยัน

    await click(exact('ยืนยัน'))
    expect(global.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = global.fetch.mock.calls[0]
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload')
    expect(init.method).toBe('POST')
    expect(init.body.get('file')).toBe(better) // ไฟล์ที่เลือกจริง ไม่ใช่รูปที่ย่อสำหรับ OCR
    expect(init.body.get('upload_preset')).toBe('demo-preset')

    expect(redeemReward).toHaveBeenCalledTimes(1)
    expect(redeemReward.mock.calls[0][1]).toMatchObject({ email: 'alice@x', proofUrl: 'https://cdn.test/proof.jpg' })
    expect(redeemReward.mock.calls[0][1].reward).toMatchObject({ id: 'r1', requireProof: true, proofKind: 'foodReceipt' })
  })

  test.each([
    ['ยอดต่ำกว่าเกณฑ์', () => LOW(150), 'อ่านยอดได้ 150.00 บาท ต่ำกว่าเกณฑ์ 200 บาท', 'ต้องใช้ใบเสร็จที่ยอดสุทธิตั้งแต่ 200 บาทขึ้นไป'],
    ['ไม่ใช่เอกสารจ่ายเงิน', () => result(CHECK.NOT_DOC, { reason: 'noDocWords' }), 'รูปนี้ไม่ใช่ใบเสร็จ สลิปโอนเงิน หรือแคปออเดอร์', 'ไม่รับบิลเขียนมือ'],
    ['อ่านยอดรวมไม่ได้', () => result(CHECK.UNREADABLE, { reason: 'noTotal' }), 'อ่านยอดรวมในรูปไม่ได้', 'ลองถ่ายใหม่ให้เห็นยอดรวมชัด'],
    ['เปิดไฟล์ไม่ได้', () => result(CHECK.NOT_DOC, { reason: 'undecodable' }), 'เปิดรูปนี้ไม่ได้', 'เลือกรูปใหม่'],
  ])('ไม่ผ่าน (%s): บอกเหตุผล + ปุ่มยืนยันปิด กดแล้วไม่เกิดอะไร + ข้อความไม่ชี้ไปหา HR/แอดมิน', async (_name, make, title, detail) => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    await answerAll(0, make())

    expect(statusBox().textContent).toContain(title)
    expect(statusBox().textContent).toContain(detail)
    expect(statusBox().textContent).not.toMatch(/HR|แอดมิน|ผู้ดูแล/) // ไม่มีทางอุทธรณ์ในแอป บอกแค่ให้เปลี่ยนรูป
    expect(statusBox().querySelector('button')).toBeNull() // ผลจริงของรูปนี้ ตรวจซ้ำไม่ช่วย → ไม่มีปุ่มตรวจอีกครั้ง
    expect(exact('ยืนยัน').disabled).toBe(true)

    await click(exact('ยืนยัน'))
    expect(global.fetch).not.toHaveBeenCalled()
    expect(redeemReward).not.toHaveBeenCalled()
    expect(text()).toContain('ยืนยันการแลก?') // กล่องยังเปิดอยู่
  })

  test('ไม่ผ่านแล้วเปลี่ยนรูป: ตรวจใหม่ทันที ผ่านแล้วกดยืนยันได้ (ผลเดิมไม่ค้าง)', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile('a.jpg'))
    await answerAll(0, LOW(150))
    expect(exact('ยืนยัน').disabled).toBe(true)

    await chooseFile(imageFile('b.jpg'))
    expect(statusBox().textContent).toContain('กำลังตรวจรูป…') // ผลเก่า (ไม่ผ่าน) หายไปแล้ว
    expect(statusBox().textContent).not.toContain('ต่ำกว่าเกณฑ์')
    expect(exact('ยืนยัน').disabled).toBe(true)

    await answerAll(1, OK(250))
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('สีกล่องผลตรวจบอกระดับ: กำลังตรวจ = กลาง · ผ่าน = เขียว · ปล่อยผ่านเพราะตรวจไม่ได้ = เหลือง · ไม่ผ่าน = แดง', async () => {
    const colors = () => ({ background: statusBox().style.background, color: statusBox().style.color })
    manualChecks()
    await openModal()
    await chooseFile(imageFile('1.jpg'))
    // (jsdom อ่านสีแบบ var(--...) ไม่ได้ จึงเช็คแค่ว่า "ไม่ใช่สีของระดับใดเลย" — ระหว่างตรวจยังไม่ใช่ผ่าน/ไม่ผ่าน)
    expect(['rgb(6, 95, 70)', 'rgb(146, 64, 14)', 'rgb(153, 27, 27)']).not.toContain(colors().color)

    await answerAll(0, OK(250))
    expect(colors()).toEqual({ background: 'rgb(209, 250, 229)', color: 'rgb(6, 95, 70)' })

    await chooseFile(imageFile('2.jpg'))
    await answerAll(1, result(CHECK.SKIPPED, { reason: 'timeout' }))
    expect(colors()).toEqual({ background: 'rgb(254, 243, 199)', color: 'rgb(146, 64, 14)' })

    await chooseFile(imageFile('3.jpg'))
    await answerAll(2, LOW(100))
    expect(colors()).toEqual({ background: 'rgb(254, 226, 226)', color: 'rgb(153, 27, 27)' })
  })

  test('เครื่องตรวจรูปไม่ได้ (ปล่อยผ่าน): ขึ้นข้อความสีเหลือง กดยืนยันได้ และรูปถูกส่งไปให้แอดมินดูตอนอนุมัติ', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    await answerAll(0, result(CHECK.SKIPPED, { reason: 'noSimd' }))

    expect(statusBox().textContent).toContain('เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้')
    expect(statusBox().textContent).toContain('กดยืนยันการแลกได้เลย')
    expect(exact('ยืนยัน').disabled).toBe(false)

    await click(exact('ยืนยัน'))
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(redeemReward).toHaveBeenCalledTimes(1)
    expect(redeemReward.mock.calls[0][1].proofUrl).toBe('https://cdn.test/proof.jpg')
  })

  test('โหลดตัวตรวจไม่สำเร็จ: ขึ้นปุ่ม "ตรวจอีกครั้ง" (รูปเดิม) ระหว่างนี้ยืนยันไม่ได้ กดแล้วตรวจใหม่จนผ่าน', async () => {
    manualChecks()
    await openModal()
    const file = imageFile()
    await chooseFile(file)
    await answerAll(0, result(CHECK.LOAD_FAILED, { reason: 'load' }))

    expect(statusBox().textContent).toContain('โหลดตัวตรวจรูปไม่สำเร็จ')
    expect(exact('ยืนยัน').disabled).toBe(true)
    expect(exact('ตรวจอีกครั้ง')).toBeDefined()

    await click(exact('ตรวจอีกครั้ง'))
    expect(checkFoodReceipt).toHaveBeenCalledTimes(2)
    expect(calls[1].file).toBe(file) // รูปเดิม (เลือกซ้ำไม่ได้ เพราะช่องเลือกไฟล์ไม่ยิง change ถ้าเป็นไฟล์เดิม)
    expect(calls[1].opts.minAmount).toBe(200)
    expect(statusBox().textContent).toContain('กำลังตรวจรูป…')
    expect(exact('ตรวจอีกครั้ง')).toBeUndefined()

    await answerAll(1, OK(260))
    expect(statusBox().textContent).toContain('อ่านยอดได้ 260.00 บาท ✓')
    expect(exact('ตรวจอีกครั้ง')).toBeUndefined()
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('โหลดพลาดครั้งที่สอง = ตัวตรวจคืน "ปล่อยผ่าน" → ไม่บล็อกพนักงาน', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    await answerAll(0, result(CHECK.LOAD_FAILED, { reason: 'load' }))
    await click(exact('ตรวจอีกครั้ง'))
    await answerAll(1, result(CHECK.SKIPPED, { reason: 'loadFailed' }))
    expect(exact('ตรวจอีกครั้ง')).toBeUndefined()
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('เลือกรูปใหม่ระหว่างที่รูปเก่ายังตรวจอยู่: ผลของรูปเก่าที่มาทีหลังต้องไม่ทับ (ทั้งสองลำดับ)', async () => {
    // ผลรูปใหม่มาก่อน แล้วผลรูปเก่า (ไม่ผ่าน) ตามมา
    manualChecks()
    await openModal()
    await chooseFile(imageFile('old.jpg'))
    await chooseFile(imageFile('new.jpg'))
    await answerAll(1, OK(250))
    expect(exact('ยืนยัน').disabled).toBe(false)
    await answerAll(0, LOW(100))
    expect(statusBox().textContent).toContain('อ่านยอดได้ 250.00 บาท ✓')
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('ผลรูปเก่ามาก่อนผลรูปใหม่: ยังขึ้น "กำลังตรวจรูป…" จนกว่ารูปใหม่จะเสร็จ (ผลเก่าที่ผ่านก็ไม่ทำให้ปุ่มเปิดผิดรูป)', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile('old.jpg'))
    await chooseFile(imageFile('new.jpg'))
    await answerAll(0, OK(999)) // รูปเก่าผ่าน แต่ไม่ใช่รูปที่เลือกอยู่แล้ว
    expect(statusBox().textContent).toContain('กำลังตรวจรูป…')
    expect(statusBox().textContent).not.toContain('999')
    expect(exact('ยืนยัน').disabled).toBe(true)

    await answerAll(1, LOW(120))
    expect(statusBox().textContent).toContain('อ่านยอดได้ 120.00 บาท ต่ำกว่าเกณฑ์ 200 บาท')
    expect(exact('ยืนยัน').disabled).toBe(true)
  })

  test('ยกเลิกการเลือกรูป (ช่องเลือกไฟล์ว่าง) ระหว่างตรวจ: กล่องผลตรวจหาย ไม่ส่งอะไรให้ตัวตรวจ และผลที่มาทีหลังไม่ย้อนกลับมา', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    await chooseFile(null)
    expect(statusBox()).toBeNull()
    expect(preview()).toBeNull()
    expect(checkFoodReceipt).toHaveBeenCalledTimes(1) // ยกเลิกการเลือก ≠ รูปใหม่: ไม่มีรูปให้ตรวจ — ห้ามส่ง null เข้าตัวตรวจ (จะไปโหลดตัวตรวจเปล่าๆ)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1') // คืน URL ของรูปที่ยกเลิกทันที
    await answerAll(0, OK(250))
    expect(statusBox()).toBeNull()
    expect(exact('ยืนยัน').disabled).toBe(false) // ไม่มีรูป → กดแล้วขึ้น "กรุณาแนบรูป"
    expect(checkFoodReceipt).toHaveBeenCalledTimes(1)
  })

  test('เปิดกล่องของรางวัลชิ้นอื่นระหว่างที่กล่องเดิมยังเล่นอนิเมชันปิด: กล่องใหม่เริ่มสะอาด (รูป/ผลตรวจของกล่องเดิมไม่ติดมา)', async () => {
    // เครื่องจริงกดไม่ได้ (กล่องทึบบังการ์ดอยู่) แต่การเปิดกล่องต้องไม่พึ่งว่า "ทางปิดกล่องทุกทางล้างรูปให้แล้ว" — เปิดกล่องใหม่ = เริ่มจากศูนย์เสมอ
    rewardsData = [{ id: 'r1', data: () => FOOD }, { id: 'r2', data: () => ({ ...FOOD, name: 'ค่าอาหาร 2' }) }]
    checkFoodReceipt.mockResolvedValue(OK(250))
    await render()
    const redeemButtons = () => [...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'แลกเลย!')
    expect(redeemButtons()).toHaveLength(2)
    await click(redeemButtons()[0])
    await chooseFile(imageFile())
    expect(statusBox().textContent).toContain('อ่านยอดได้ 250.00 บาท ✓')
    expect(preview()).not.toBeNull()

    await click(exact('ยกเลิก')) // เริ่มอนิเมชันปิด (280 ms) — กล่องเดิมยังไม่หาย
    await click(redeemButtons()[1])
    expect(statusBox()).toBeNull()
    expect(preview()).toBeNull()
    expect(fileInput().value).toBe('')
    await act(async () => { await new Promise((r) => setTimeout(r, 320)) }) // ปล่อยตัวจับเวลาของการปิดเดิมให้จบ ไม่ให้รั่วไปเทสต์อื่น
  })

  test('ปิดกล่องระหว่างที่ยังตรวจอยู่: ปล่อยตัวตรวจทันที, ผลที่มาทีหลังถูกทิ้ง, เปิดใหม่ได้กล่องสะอาด', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    expect(releaseReceiptChecker).not.toHaveBeenCalled()

    await cancelModal()
    expect(text()).not.toContain('ยืนยันการแลก?')
    expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)

    await answerAll(0, OK(250)) // ผลมาช้า (หลังปิดไปแล้ว)
    await click(exact('แลกเลย!'))
    expect(text()).toContain('ยืนยันการแลก?')
    expect(preloadReceiptChecker).toHaveBeenCalledTimes(2) // เปิดครั้งใหม่ → โหลดรอไว้อีกรอบ
    expect(statusBox()).toBeNull() // ไม่มีผลของรูปรอบก่อนหลงมา
    expect(preview()).toBeNull()
    expect(fileInput().value).toBe('')
  })

  test('ออกจากหน้าขณะกล่องยืนยันเปิดอยู่ (unmount): ปล่อยตัวตรวจคืนหน่วยความจำ', async () => {
    manualChecks()
    await openModal()
    expect(releaseReceiptChecker).not.toHaveBeenCalled()
    act(() => root.unmount())
    expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)
    root = createRoot(container) // afterEach จะ unmount อีกรอบ
  })

  test('ตัวตรวจโยน error ออกมา (ไม่ควรเกิด): ถือว่าตรวจไม่ได้ ปล่อยผ่าน ไม่บล็อกเพราะบั๊กของเรา', async () => {
    checkFoodReceipt.mockRejectedValue(new Error('boom'))
    await openModal()
    await chooseFile(imageFile())
    expect(statusBox().textContent).toContain('เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้')
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('ตัวตรวจคืน null ทั้งที่ยังเป็นรูปปัจจุบัน (ไม่ควรเกิด): ไม่ค้างหน้า "กำลังตรวจ" — ขึ้น "ยังไม่ได้ตรวจรูป" + ปุ่มตรวจอีกครั้ง ยืนยันไม่ได้', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile())
    await answerAll(0, null)
    expect(statusBox().textContent).toContain('ยังไม่ได้ตรวจรูป')
    expect(statusBox().textContent).not.toContain('กำลังตรวจรูป')
    expect(exact('ยืนยัน').disabled).toBe(true)

    await click(exact('ตรวจอีกครั้ง'))
    await answerAll(1, OK(250))
    expect(exact('ยืนยัน').disabled).toBe(false)
  })

  test('บอกความคืบหน้า: ระหว่างโหลดตัวตรวจ/อ่านตัวหนังสือ และไม่หลงเอาของรูปเก่ามาแสดง', async () => {
    manualChecks()
    await openModal()
    await chooseFile(imageFile('old.jpg'))
    await chooseFile(imageFile('new.jpg'))

    await act(async () => { calls[0].opts.onPhase('reading') }) // รูปเก่าถูกแทนที่แล้ว → เมินสถานะของมัน
    expect(statusBox().textContent).not.toContain('กำลังอ่านตัวหนังสือในรูป')

    await act(async () => { calls[1].opts.onPhase('loading') })
    expect(statusBox().textContent).toContain('กำลังตรวจรูป…')
    expect(statusBox().textContent).toContain('กำลังโหลดตัวตรวจรูป (ครั้งแรกอาจใช้เวลาสักครู่)')

    await act(async () => { calls[1].opts.onPhase('reading') })
    expect(statusBox().textContent).toContain('กำลังอ่านตัวหนังสือในรูป')
    expect(statusBox().textContent).not.toContain('กำลังโหลดตัวตรวจรูป')

    await answerAll(1, OK(250))
    expect(statusBox().textContent).not.toContain('กำลังอ่านตัวหนังสือในรูป') // จบแล้ว ไม่ค้างข้อความความคืบหน้า
  })

  test('แลกสำเร็จ: ปิดกล่อง ปล่อยตัวตรวจ และไม่ทิ้งรูป/ผลตรวจไว้', async () => {
    checkFoodReceipt.mockResolvedValue(OK(250))
    await openModal()
    await chooseFile(imageFile())
    await click(exact('ยืนยัน'))

    expect(text()).toContain('แลก "ค่าอาหาร" สำเร็จ!')
    expect(text()).not.toContain('ยืนยันการแลก?')
    expect(statusBox()).toBeNull()
    expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1') // คืนรูปตัวอย่างทันทีที่ปิดกล่อง ไม่รอให้เปิดกล่องรอบหน้า
    expect(mockAuth.patchProfile).toHaveBeenCalledWith({ points: 700 })
  })

  test.each([
    ['ของหมดแล้ว (มีคนตัดหน้า)', () => new Error('ของหมดแล้ว'), 'ไม่ทันจ้า! มีคนตัดหน้า'],
    ['ราคาเพิ่งเปลี่ยน', () => Object.assign(new Error('ราคารางวัลเพิ่งเปลี่ยน กรุณาดูราคาใหม่แล้วกดแลกอีกครั้ง'), { code: 'PRICE_CHANGED' }), 'ราคารางวัลเพิ่งเปลี่ยน'],
  ])('แลกไม่สำเร็จแล้วกล่องปิดเอง (%s): ปล่อยตัวตรวจ ไม่ทิ้งรูป/ผลตรวจไว้', async (_name, makeError, expected) => {
    checkFoodReceipt.mockResolvedValue(OK(250))
    redeemReward.mockRejectedValue(makeError())
    await openModal()
    await chooseFile(imageFile())
    await click(exact('ยืนยัน'))

    expect(text()).toContain(expected)
    expect(text()).not.toContain('ยืนยันการแลก?')
    expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1') // คืนรูปตัวอย่างทันทีที่กล่องปิดเอง ไม่รอให้เปิดกล่องรอบหน้า
    await click(exact('แลกเลย!'))
    expect(statusBox()).toBeNull()
    expect(preview()).toBeNull()
  })

  test('แลกไม่สำเร็จด้วยเหตุทั่วไป (กล่องยังเปิด): ผลตรวจเดิมยังอยู่ กดยืนยันซ้ำได้โดยไม่ต้องตรวจรูปใหม่', async () => {
    checkFoodReceipt.mockResolvedValue(OK(250))
    redeemReward.mockRejectedValueOnce(new Error('เครือข่ายขัดข้อง'))
    await openModal()
    await chooseFile(imageFile())
    await click(exact('ยืนยัน'))

    expect(text()).toContain('⚠️ เครือข่ายขัดข้อง')
    expect(statusBox().textContent).toContain('อ่านยอดได้ 250.00 บาท ✓')
    expect(exact('ยืนยัน').disabled).toBe(false)
    expect(releaseReceiptChecker).not.toHaveBeenCalled()

    await click(exact('ยืนยัน')) // รอบสอง ผ่าน (mockResolvedValue จาก beforeEach)
    expect(redeemReward).toHaveBeenCalledTimes(2)
    expect(checkFoodReceipt).toHaveBeenCalledTimes(1)
    expect(text()).toContain('แลก "ค่าอาหาร" สำเร็จ!')
  })

  test('เลือกรูปแล้วข้อความเตือน "กรุณาแนบรูป" ที่ค้างอยู่หายไป', async () => {
    checkFoodReceipt.mockResolvedValue(OK(250))
    await openModal()
    await click(exact('ยืนยัน'))
    expect(text()).toContain('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
    await chooseFile(imageFile())
    expect(text()).not.toContain('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
  })
})

describe('รางวัลที่แนบรูปธรรมดา / ไม่ต้องแนบ — ไม่แตะด่านตรวจ', () => {
  test.each([
    ['proofKind = any', { ...BASE, requireProof: true, proofKind: 'any' }],
    ['รางวัลเดิมที่ไม่มีฟิลด์ proofKind', { ...BASE, requireProof: true }],
    ['proofKind ที่ไม่รู้จัก (พิมพ์ผิด/ค่าจากเวอร์ชันอื่น)', { ...BASE, requireProof: true, proofKind: 'FoodReceipt' }],
  ])('%s: ข้อความเดิม ไม่มีกติกาใบเสร็จ เลือกรูปแล้วกดยืนยันได้ทันที ไม่ตรวจ ไม่โหลดตัวตรวจ และอัปโหลด/แลกตามปกติ', async (_name, reward) => {
    useReward(reward)
    await openModal()
    expect(text()).toContain('📎 แนบรูปหลักฐาน (เช่น ใบเสร็จ) *')
    expect(text()).not.toContain('ยอดสุทธิตั้งแต่')

    const file = imageFile()
    await chooseFile(file)
    expect(statusBox()).toBeNull()
    expect(preview()).not.toBeNull() // ยังมีรูปตัวอย่างเหมือนเดิม
    expect(exact('ยืนยัน').disabled).toBe(false)

    await click(exact('ยืนยัน'))
    expect(global.fetch.mock.calls[0][1].body.get('file')).toBe(file)
    expect(redeemReward.mock.calls[0][1].proofUrl).toBe('https://cdn.test/proof.jpg')
    expect(checkFoodReceipt).not.toHaveBeenCalled()
    expect(preloadReceiptChecker).not.toHaveBeenCalled()
    expect(releaseReceiptChecker).not.toHaveBeenCalled()
  })

  test('ติ๊กไม่ต้องแนบรูปแล้วแต่ proofKind ยังค้างเป็น foodReceipt: ไม่มีช่องแนบรูปและไม่มีด่านใดๆ แลกได้เลย', async () => {
    useReward({ ...BASE, requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: 999 })
    await openModal()
    expect(fileInput()).toBeNull()
    expect(exact('ยืนยัน').disabled).toBe(false)
    await click(exact('ยืนยัน'))
    expect(redeemReward.mock.calls[0][1].proofUrl).toBeNull()
    expect(global.fetch).not.toHaveBeenCalled()
    expect(preloadReceiptChecker).not.toHaveBeenCalled()
    expect(checkFoodReceipt).not.toHaveBeenCalled()
  })

  test('รางวัลที่ไม่มีเงื่อนไขหลักฐาน: ไม่แตะตัวตรวจเลย', async () => {
    useReward(BASE)
    await openModal()
    await click(exact('ยืนยัน'))
    expect(redeemReward).toHaveBeenCalledTimes(1)
    expect(preloadReceiptChecker).not.toHaveBeenCalled()
    expect(releaseReceiptChecker).not.toHaveBeenCalled()
  })

  test('อัปโหลดรูปไม่สำเร็จ: ขึ้นข้อความ ไม่แลก กล่องยังเปิด', async () => {
    useReward({ ...BASE, requireProof: true, proofKind: 'any' })
    global.fetch.mockResolvedValue({ ok: false })
    await openModal()
    await chooseFile(imageFile())
    await click(exact('ยืนยัน'))
    expect(text()).toContain('⚠️ อัปโหลดรูปไม่สำเร็จ')
    expect(redeemReward).not.toHaveBeenCalled()
    expect(text()).toContain('ยืนยันการแลก?')
  })

  test('เลือกรูปใหม่แล้วข้อความ error เดิม (เช่น "กรุณาแนบรูป") หายไป', async () => {
    useReward({ ...BASE, requireProof: true, proofKind: 'any' })
    await openModal()
    await click(exact('ยืนยัน'))
    expect(text()).toContain('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
    await chooseFile(imageFile())
    expect(text()).not.toContain('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
  })
})

describe('รูปตัวอย่าง (object URL)', () => {
  test('สร้างครั้งเดียวต่อรูปแม้ re-render หลายรอบ (สถานะตรวจเปลี่ยน); เปลี่ยนรูป/ปิดกล่อง → คืน URL เดิม', async () => {
    manualChecks()
    await openModal()
    const a = imageFile('a.jpg')
    await chooseFile(a)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).toHaveBeenCalledWith(a)
    expect(preview().getAttribute('src')).toBe('blob:preview-1')

    await act(async () => { calls[0].opts.onPhase('loading') }) // re-render จากสถานะตรวจ
    await act(async () => { calls[0].opts.onPhase('reading') })
    await answerAll(0, OK(250))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1) // ไม่สร้างเพิ่ม
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    expect(preview().getAttribute('src')).toBe('blob:preview-1')

    const b = imageFile('b.jpg')
    await chooseFile(b)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith('blob:preview-1')
    expect(preview().getAttribute('src')).toBe('blob:preview-2')

    await cancelModal()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith('blob:preview-2')
  })

  test('ยกเลิกรูปแล้วเลือกรูปใหม่: ไม่มี <img> ไหนถูกชี้ไปที่ URL ที่คืนไปแล้ว (กันภาพแตก/ขอไฟล์ที่ไม่มีแล้วชั่วขณะ)', async () => {
    checkFoodReceipt.mockResolvedValue(OK(250))
    await openModal()
    await chooseFile(imageFile('a.jpg'))
    expect(preview().getAttribute('src')).toBe('blob:preview-1')
    await chooseFile(null) // ยกเลิกรูป → คืน blob:preview-1
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1')

    // ดักทุกค่าที่เคยอยู่ใน src ของ <img> นับจากตรงนี้ — ทั้งตอนสร้าง <img> ใหม่ และค่าเดิมที่ถูกแทนที่ (oldValue)
    // (ค่าเก่าที่โผล่ชั่วขณะแล้วถูกแทนที่ภายใน act เดียวกัน มองจาก DOM สุดท้ายไม่เห็น ต้องดักระหว่างทาง)
    const seen = []
    const collect = (records) => records.forEach((r) => {
      if (r.type === 'attributes') seen.push(r.oldValue, r.target.getAttribute('src'))
      r.addedNodes.forEach((n) => { if (n.tagName === 'IMG') seen.push(n.getAttribute('src')) })
    })
    const observer = new MutationObserver(collect)
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'], attributeOldValue: true })
    try {
      await chooseFile(imageFile('b.jpg'))
      collect(observer.takeRecords())
    } finally {
      observer.disconnect()
    }
    expect(preview().getAttribute('src')).toBe('blob:preview-2')
    expect(seen).toContain('blob:preview-2') // เครื่องมือดักใช้ได้จริง (เห็นค่าใหม่)
    expect(seen).not.toContain('blob:preview-1')
  })

  test('เบราว์เซอร์ไม่มี URL.createObjectURL: ไม่พัง (แค่ไม่มีรูปตัวอย่าง) และยังตรวจ/แลกได้', async () => {
    delete URL.createObjectURL
    checkFoodReceipt.mockResolvedValue(OK(250))
    await openModal()
    await chooseFile(imageFile())
    expect(preview()).toBeNull()
    expect(statusBox().textContent).toContain('อ่านยอดได้ 250.00 บาท ✓')
    expect(exact('ยืนยัน').disabled).toBe(false)
  })
})
