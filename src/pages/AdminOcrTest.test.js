import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import AdminOcrTest from './AdminOcrTest'
import { checkFoodReceipt, releaseReceiptChecker, checkCapability, browserCapabilityEnv } from '../receiptOcr'
import { CHECK } from '../foodReceipt'

// หน้าลับ /admin/ocr-test — หน้าจอจริง + กติกา/ข้อความผลตรวจจริง (foodReceipt.js, receiptSamples.js) · จำลองเฉพาะตัวอ่านรูป (receiptOcr)
// หน้านี้ต้อง "ไม่อัปโหลด ไม่แตะฐานข้อมูล": ถ้า import สายใดไปแตะ Firebase ไฟล์เทสต์นี้จะล้มตั้งแต่ตอนโหลดโมดูล
jest.mock('../firebase', () => { throw new Error('หน้าทดลองตรวจใบเสร็จต้องไม่แตะ Firebase') })
jest.mock('firebase/firestore', () => { throw new Error('หน้าทดลองตรวจใบเสร็จต้องไม่แตะ Firestore') })
jest.mock('../receiptOcr', () => ({
  PHASE: { LOADING: 'loading', READING: 'reading' },
  checkFoodReceipt: jest.fn(),
  releaseReceiptChecker: jest.fn(),
  checkCapability: jest.fn(),
  browserCapabilityEnv: jest.fn(),
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct

let container, root, realFetch
const setNavigator = (name, value) => Object.defineProperty(navigator, name, { value, configurable: true })

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // CRA resetMocks ล้าง implementation ทุกเทสต์ → ตั้งใหม่ที่นี่
  browserCapabilityEnv.mockReturnValue({ fake: 'env' })
  checkCapability.mockReturnValue({ ok: true })
  setNavigator('hardwareConcurrency', 8)
  setNavigator('deviceMemory', 4)
  let n = 0
  URL.createObjectURL = jest.fn(() => `blob:thumb-${(n += 1)}`)
  URL.revokeObjectURL = jest.fn()
  realFetch = global.fetch
  global.fetch = jest.fn() // ถ้าหน้านี้เผลออัปโหลด จะเห็นจาก fetch ที่ถูกเรียก
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  global.fetch = realFetch
  delete URL.createObjectURL
  delete URL.revokeObjectURL
  delete navigator.hardwareConcurrency
  delete navigator.deviceMemory
  delete navigator.clipboard
})

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const render = async () => { await act(async () => { root.render(<AdminOcrTest />) }); await flush() }
const text = () => container.textContent
const button = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === label)
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }); await flush() }
const fileInput = () => container.querySelector('input[type="file"]')
const thresholdInput = () => container.querySelector('#ocr-threshold')
const file = (name, kb = 2) => new File(['x'.repeat(kb * 1024)], name, { type: 'image/jpeg' })
const pick = async (...files) => {
  Object.defineProperty(fileInput(), 'files', { value: files, configurable: true })
  await act(async () => { fileInput().dispatchEvent(new Event('change', { bubbles: true })) })
  await flush()
}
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
const expectedSelect = (name) => container.querySelector(`select[aria-label="ผลที่ควรเป็นของ ${name}"]`)
// ผลจำลอง
const result = (status, extra = {}) => ({ status, amount: null, minAmount: 200, label: null, reason: null, ms: 2000, ...extra })
const OK = (amount = 250, extra = {}) => result(CHECK.OK, { amount, label: 'รวมสุทธิ', text: 'ร้านอาหาร\nรวมสุทธิ 250.00', confidence: 91.4, ...extra })
// ทุกครั้งที่ถูกเรียกจะได้ "คำตอบที่ยังไม่มา" — เทสต์สั่งให้คำตอบมาเมื่อไรก็ได้
let calls
const manualChecks = () => {
  calls = []
  checkFoodReceipt.mockImplementation((f, opts) => new Promise((resolve) => { calls.push({ file: f, opts, resolve }) }))
}
const answer = async (i, value) => { await act(async () => { calls[i].resolve(value) }); await flush() }
// สีตามระดับ (jsdom แปลง #hex เป็น rgb(...))
const GREEN = { background: 'rgb(209, 250, 229)', color: 'rgb(6, 95, 70)' }
const YELLOW = { background: 'rgb(254, 243, 199)', color: 'rgb(146, 64, 14)' }
const RED = { background: 'rgb(254, 226, 226)', color: 'rgb(153, 27, 27)' }
const styleOf = (el) => ({ background: el.style.background, color: el.style.color })
const banner = () => container.querySelector('[role="status"]')
// กล่องสีของผลตรวจ = div ที่ตั้งสีพื้น และมีลูกเป็น div หัวข้อขึ้นต้นด้วยข้อความที่ระบุ
const verdictBox = (startsWith) => [...container.querySelectorAll('div')].find((d) => d.style.background && [...d.children].some((c) => c.tagName === 'DIV' && c.textContent.startsWith(startsWith)))

test('เปิดหน้า: อธิบายว่าไม่อัปโหลดไม่บันทึก, บอกว่าเครื่องนี้รันตัวตรวจได้ + สเปกเครื่อง, เกณฑ์เริ่มต้น 200, ยังไม่ตรวจอะไร', async () => {
  await render()
  expect(text()).toContain('ทดลองตรวจใบเสร็จ')
  expect(text()).toContain('ไม่อัปโหลดรูปไปไหน ไม่บันทึกอะไรเลย')
  expect(text()).toContain('✅ เครื่องนี้รันตัวตรวจได้')
  expect(text()).toContain('CPU 8 แกน · RAM ≥ 4 GB')
  expect(thresholdInput().value).toBe('200')
  expect(thresholdInput().type).toBe('number')
  expect(thresholdInput().min).toBe('1') //     เกณฑ์ 0 = ผ่านทุกยอด จึงไม่ให้กรอกต่ำกว่า 1
  expect(thresholdInput().step).toBe('0.01') // ระบุสตางค์ได้
  expect(styleOf(banner())).toEqual(GREEN)
  expect(text()).toContain('ยอดสุทธิตั้งแต่ 200 บาท · ต้องเห็นยอดรวมชัด · ไม่รับบิลเขียนมือ')
  expect(fileInput().multiple).toBe(true)
  expect(fileInput().accept).toBe('image/*')
  expect(checkFoodReceipt).not.toHaveBeenCalled()
  expect(button('🗑️ ล้างผล')).toBeUndefined() // ยังไม่มีผลให้ล้าง
  expect(checkCapability).toHaveBeenCalledWith({ fake: 'env' }) // ใช้ผลตรวจความสามารถของเครื่องจริง
})

test('เครื่องที่รันตัวตรวจไม่ได้: ขึ้นคำเตือนพร้อมเหตุผล และบอกว่าพนักงานเครื่องแบบนี้ถูกปล่อยผ่าน', async () => {
  checkCapability.mockReturnValue({ ok: false, reason: 'noSimd' })
  await render()
  expect(text()).toContain('⚠️ เครื่องนี้รันตัวตรวจไม่ได้: เบราว์เซอร์ไม่รองรับ WebAssembly SIMD')
  expect(text()).toContain('แอดมินดูรูปตอนอนุมัติ')
  expect(text()).not.toContain('✅ เครื่องนี้รันตัวตรวจได้')
  expect(styleOf(banner())).toEqual(YELLOW)
})

test.each([
  ['รู้ทั้ง CPU และ RAM', 8, 4, '✅ เครื่องนี้รันตัวตรวจได้ · CPU 8 แกน · RAM ≥ 4 GB'],
  ['รู้แต่ CPU (เช่น Safari/Firefox ไม่บอก RAM)', 8, undefined, '✅ เครื่องนี้รันตัวตรวจได้ · CPU 8 แกน'],
  ['รู้แต่ RAM', undefined, 4, '✅ เครื่องนี้รันตัวตรวจได้ · RAM ≥ 4 GB'],
  ['ไม่รู้เลย', undefined, undefined, '✅ เครื่องนี้รันตัวตรวจได้'],
])('สเปกเครื่อง (%s): โชว์เฉพาะที่เบราว์เซอร์บอก ไม่มีตัวคั่นหรือคำว่า CPU/RAM ค้าง', async (_name, cpu, ram, expected) => {
  // ⚠️ ใช้ delete ไม่ได้: beforeEach ตั้งเป็นพร็อพเพอร์ตีของ navigator เอง → delete แล้วจะเผยค่าจริงของ jsdom (getter บน prototype) กลับมา
  // ต้องตั้งเป็น undefined ตรงๆ (เบราว์เซอร์อย่าง Safari/Firefox ไม่มี deviceMemory = อ่านได้ undefined)
  setNavigator('hardwareConcurrency', cpu)
  setNavigator('deviceMemory', ram)
  await render()
  expect(banner().textContent).toBe(expected)
})

test('เลือกหลายรูป: ตรวจ "ทีละรูปตามลำดับ" (รูปถัดไปเริ่มหลังรูปก่อนหน้าจบ) ระหว่างนั้นเลือกรูปเพิ่มไม่ได้', async () => {
  manualChecks()
  await render()
  const a = file('a.jpg')
  const b = file('b.jpg', 5)
  await pick(a, b)

  expect(text()).toContain('a.jpg')
  expect(text()).toContain('2 KB')
  expect(text()).toContain('b.jpg')
  expect(text()).toContain('5 KB')
  expect(calls).toHaveLength(1) // ตรวจรูปแรกอยู่ — รูปที่สองรอคิว
  expect(calls[0].file).toBe(a)
  expect(text()).toContain('⏳ รอคิว')
  expect(fileInput().disabled).toBe(true)
  expect(button('📋 คัดลอกสรุป (ตาราง)')).toBeUndefined() // ยังไม่มีผลสักรูป → ยังไม่มีอะไรให้คัดลอก
  expect(text()).not.toContain('📊 สรุป')

  await answer(0, OK(250))
  expect(button('📋 คัดลอกสรุป (ตาราง)')).toBeDefined()
  expect(calls).toHaveLength(2)
  expect(calls[1].file).toBe(b)
  expect(fileInput().disabled).toBe(true)

  await answer(1, OK(300))
  expect(fileInput().disabled).toBe(false)
  expect(text()).not.toContain('⏳ รอคิว')
})

test('ส่งเกณฑ์ที่กรอกให้ตัวตรวจ (รูปที่ตรวจหลังเปลี่ยนเกณฑ์) และกติกาที่พนักงานจะเห็นเปลี่ยนตาม', async () => {
  manualChecks()
  await render()
  await setInput(thresholdInput(), '350')
  expect(thresholdInput().value).toBe('350') // ช่องแสดงสิ่งที่พิมพ์ (ไม่เด้งกลับเป็นค่าเริ่มต้น)
  expect(text()).toContain('ยอดสุทธิตั้งแต่ 350 บาท')
  await pick(file('a.jpg'))
  expect(calls[0].opts.minAmount).toBe('350')
  expect(typeof calls[0].opts.onPhase).toBe('function')
})

test('แสดงผลต่อรูป: ผ่าน (เขียว) พร้อมยอด/บรรทัดที่อ่าน/ความมั่นใจ/เวลา/ข้อความดิบ — ไม่ได้อัปโหลดอะไร', async () => {
  checkFoodReceipt.mockResolvedValue(OK(250, { ms: 3400 }))
  await render()
  await pick(file('receipt.jpg'))

  expect(text()).toContain('✅ กดยืนยันได้ — อ่านยอดได้ 250.00 บาท ✓')
  expect(text()).toContain('สถานะ ok')
  expect(text()).toContain('ยอดที่อ่านได้ 250.00 บาท')
  expect(text()).toContain('อ่านจากบรรทัด "รวมสุทธิ"')
  expect(text()).toContain('ความมั่นใจ OCR 91%')
  expect(text()).toContain('ใช้เวลา 3.4 วินาที')
  const raw = container.querySelector('details')
  expect(raw.querySelector('summary').textContent).toBe('ข้อความดิบที่ OCR อ่านได้')
  expect(raw.querySelector('pre').textContent).toBe('ร้านอาหาร\nรวมสุทธิ 250.00')
  expect(container.querySelector('img[alt="receipt.jpg"]').getAttribute('src')).toBe('blob:thumb-1')
  expect(global.fetch).not.toHaveBeenCalled()
  // ผ่านปกติ: ไม่มีเหตุผล/ข้อผิดพลาด และไม่โชว์ "ถูกยกเลิก/รอคิว"
  expect(text()).not.toContain('เหตุผล:')
  expect(text()).not.toContain('ข้อผิดพลาด:')
  expect(text()).not.toContain('ถูกยกเลิก')
  expect(text()).not.toContain('⏳ รอคิว')
})

test('ผลที่ไม่มีบรรทัดป้าย/ความมั่นใจ/ข้อความดิบ: ไม่โชว์ส่วนนั้นเลย (ไม่ขึ้น "null" หรือกล่องว่าง)', async () => {
  checkFoodReceipt.mockResolvedValue(result(CHECK.NOT_DOC, { ms: 1500 }))
  await render()
  await pick(file('menu.jpg'))
  expect(text()).toContain('⛔ กดยืนยันไม่ได้ — รูปนี้ไม่ใช่ใบเสร็จ สลิปโอนเงิน หรือแคปออเดอร์')
  expect(text()).toContain('สถานะ notDoc')
  expect(text()).not.toContain('ยอดที่อ่านได้')
  expect(text()).not.toContain('อ่านจากบรรทัด')
  expect(text()).not.toContain('ความมั่นใจ')
  expect(text()).not.toContain('เหตุผล:')
  expect(container.querySelector('details')).toBeNull()
})

test('ค่าที่เป็นศูนย์ยังต้องโชว์ (ยอด 0 บาท / ความมั่นใจ 0%) ไม่ถูกมองเป็น "ไม่มีค่า"', async () => {
  checkFoodReceipt.mockResolvedValue(result(CHECK.LOW, { amount: 0, label: 'ยอดรวม', confidence: 0, text: 'x' }))
  await render()
  await pick(file('zero.jpg'))
  expect(text()).toContain('ยอดที่อ่านได้ 0.00 บาท')
  expect(text()).toContain('ความมั่นใจ OCR 0%')
})

test('ข้อความดิบที่ว่างเปล่ายังมีกล่องให้เปิดดู และบอกว่า "(ว่าง)"', async () => {
  checkFoodReceipt.mockResolvedValue(result(CHECK.NOT_DOC, { reason: 'noText', text: '', confidence: 12 }))
  await render()
  await pick(file('blank.jpg'))
  expect(container.querySelector('details pre').textContent).toBe('(ว่าง)')
})

test('ผลที่ถูกบล็อก (แดง) บอกเหตุผล; ผลที่ปล่อยผ่านเพราะตรวจไม่ได้ (เหลือง) บอกสาเหตุภาษาคน + รหัส', async () => {
  checkFoodReceipt
    .mockResolvedValueOnce(result(CHECK.LOW, { amount: 150, label: 'ยอดรวม', text: 'x', confidence: 80, reason: null }))
    .mockResolvedValueOnce(result(CHECK.UNREADABLE, { reason: 'noTotal', text: 'ร้านนี้', confidence: 70 }))
    .mockResolvedValueOnce(result(CHECK.SKIPPED, { reason: 'previousCrash', ms: 12 }))
  await render()
  await pick(file('low.jpg'), file('unread.jpg'), file('skipped.jpg'))

  expect(text()).toContain('⛔ กดยืนยันไม่ได้ — อ่านยอดได้ 150.00 บาท ต่ำกว่าเกณฑ์ 200 บาท')
  expect(text()).toContain('⛔ กดยืนยันไม่ได้ — อ่านยอดรวมในรูปไม่ได้')
  expect(text()).toContain('เหตุผล: เป็นเอกสารจ่ายเงิน แต่หายอดรวมไม่เจอ (noTotal)')
  expect(text()).toContain('✅ กดยืนยันได้ — เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้')
  expect(text()).toContain('เหตุผล: ครั้งก่อนแท็บค้าง/ล่มกลางทาง → ปล่อยผ่านหนึ่งครั้ง (ตรวจรูปนี้ซ้ำจะอ่านจริง) (previousCrash)')
  // ผลที่ปล่อยผ่านไม่มีข้อความดิบ → ไม่มีกล่องข้อความดิบของรูปนั้น (2 ใน 3 รูปมี text)
  expect(container.querySelectorAll('details')).toHaveLength(2)
  // รายละเอียด "ต้องทำอะไรต่อ" ของแต่ละระดับ (ข้อความเดียวกับที่พนักงานเห็น)
  expect(text()).toContain('ต้องใช้ใบเสร็จที่ยอดสุทธิตั้งแต่ 200 บาทขึ้นไป')
  expect(text()).toContain('ลองถ่ายใหม่ให้เห็นยอดรวมชัด')
  expect(text()).toContain('กดยืนยันการแลกได้เลย แอดมินจะดูรูปของคุณตอนอนุมัติ')
})

test('สีกล่องผลตรวจบอกระดับ: ผ่าน = เขียว · ปล่อยผ่านเพราะตรวจไม่ได้ = เหลือง · ถูกบล็อก = แดง', async () => {
  checkFoodReceipt
    .mockResolvedValueOnce(OK(250))
    .mockResolvedValueOnce(result(CHECK.SKIPPED, { reason: 'timeout' }))
    .mockResolvedValueOnce(result(CHECK.LOW, { amount: 100 }))
  await render()
  await pick(file('a.jpg'), file('b.jpg'), file('c.jpg'))
  expect(styleOf(verdictBox('✅ กดยืนยันได้ — อ่านยอดได้'))).toEqual(GREEN)
  expect(styleOf(verdictBox('✅ กดยืนยันได้ — เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้'))).toEqual(YELLOW)
  expect(styleOf(verdictBox('⛔ กดยืนยันไม่ได้'))).toEqual(RED)
})

test('กล่องผลตรวจ: ผลที่ผ่านไม่มีรายละเอียด → มีบรรทัดหัวข้อบรรทัดเดียว (ไม่เหลือบรรทัดว่างที่ดันกล่องให้สูงเกิน); ผลที่มีรายละเอียด → หัวข้อ + รายละเอียด', async () => {
  checkFoodReceipt
    .mockResolvedValueOnce(OK(250))
    .mockResolvedValueOnce(result(CHECK.SKIPPED, { reason: 'timeout' }))
    .mockResolvedValueOnce(result(CHECK.LOW, { amount: 100 }))
  await render()
  await pick(file('a.jpg'), file('b.jpg'), file('c.jpg'))
  const ok = verdictBox('✅ กดยืนยันได้ — อ่านยอดได้')
  expect(ok.children).toHaveLength(1)
  expect(ok.textContent).toBe('✅ กดยืนยันได้ — อ่านยอดได้ 250.00 บาท ✓')
  const skipped = verdictBox('✅ กดยืนยันได้ — เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้')
  expect(skipped.children).toHaveLength(2)
  expect(skipped.children[1].textContent).toBe('กดยืนยันการแลกได้เลย แอดมินจะดูรูปของคุณตอนอนุมัติ')
  const low = verdictBox('⛔ กดยืนยันไม่ได้')
  expect(low.children).toHaveLength(2)
  expect(low.children[1].textContent).toContain('ต้องใช้ใบเสร็จที่ยอดสุทธิตั้งแต่ 200 บาทขึ้นไป')
})

test('reason ที่ไม่รู้จักโชว์รหัสตรงๆ (ไม่ซ้ำเป็นข้อความว่าง) และ error ที่ตัวตรวจแนบมาแสดงให้เห็น', async () => {
  checkFoodReceipt.mockResolvedValue(result(CHECK.SKIPPED, { reason: 'somethingNew', error: 'boom: out of memory', ms: 500 }))
  await render()
  await pick(file('a.jpg'))
  expect(text()).toContain('เหตุผล: somethingNew (somethingNew)')
  expect(text()).toContain('ข้อผิดพลาด: boom: out of memory')
})

test.each([
  ['noTotal', 'เป็นเอกสารจ่ายเงิน แต่หายอดรวมไม่เจอ'],
  ['implausible', 'พบตัวเลขยอดใหญ่ผิดปกติ'],
  ['lowConfidence', 'ข้อความอ่านได้ไม่ชัด'],
  ['noText', 'แทบไม่มีตัวหนังสือในรูป'],
  ['noDocWords', 'มีตัวหนังสือแต่ไม่ใช่เอกสารจ่ายเงิน'],
  ['undecodable', 'เบราว์เซอร์เปิดไฟล์นี้เป็นรูปไม่ได้'],
  ['load', 'โหลดตัวตรวจไม่สำเร็จ (ครั้งแรก'],
  ['loadFailed', 'โหลดตัวตรวจไม่สำเร็จ 2 ครั้งติดกัน'],
  ['previousCrash', 'ครั้งก่อนแท็บค้าง/ล่มกลางทาง'],
  ['timeout', 'ใช้เวลาเกินกำหนด'],
  ['error', 'เกิดข้อผิดพลาดที่ไม่คาดคิด'],
  ['noWasm', 'เบราว์เซอร์ไม่มี WebAssembly'],
  ['noWorker', 'เบราว์เซอร์ไม่มี Web Worker'],
  ['noImage', 'เบราว์เซอร์เปิด/วาดรูปไม่ได้'],
  ['noSimd', 'เบราว์เซอร์ไม่รองรับ WebAssembly SIMD'],
])('คำอธิบายเหตุผลภาษาคน: %s', async (reason, expected) => {
  checkFoodReceipt.mockResolvedValue(result(CHECK.SKIPPED, { reason }))
  await render()
  await pick(file('a.jpg'))
  expect(text()).toContain(`เหตุผล: ${expected}`)
  expect(text()).toContain(`(${reason})`)
})

test('บอกความคืบหน้าระหว่างตรวจ (เตรียมรูป → โหลดตัวตรวจ → อ่านตัวหนังสือ) แล้วหายเมื่อเสร็จ; สถานะของรูปที่ถูกล้างไปแล้วไม่โผล่', async () => {
  manualChecks()
  await render()
  await pick(file('a.jpg'))
  expect(text()).toContain('กำลังเตรียมรูป…')

  await act(async () => { calls[0].opts.onPhase('loading') })
  expect(text()).toContain('กำลังโหลดตัวตรวจ…')
  await act(async () => { calls[0].opts.onPhase('reading') })
  expect(text()).toContain('กำลังอ่านตัวหนังสือ…')
  expect(text()).not.toContain('กำลังโหลดตัวตรวจ…')

  await answer(0, OK(250))
  expect(text()).not.toContain('กำลังอ่านตัวหนังสือ…')
  expect(container.querySelector('.spinner')).toBeNull()

  // ล้างผลระหว่างตรวจแล้วตัวตรวจยังส่งสถานะตามมา → ไม่ทำให้รูปเก่าฟื้นขึ้นมา
  manualChecks()
  await pick(file('b.jpg'))
  const stalePhase = calls[0].opts.onPhase
  await click(button('⏹ หยุดและล้างผล'))
  await act(async () => { stalePhase('reading') })
  expect(text()).not.toContain('b.jpg')
  expect(text()).not.toContain('กำลังอ่านตัวหนังสือ…')
})

test('ระบุ "ควรผ่าน/ควรไม่ผ่าน" แล้วสรุปบล็อกผิด/หลุดผ่านต่อกลุ่ม + เวลาเฉลี่ย/ช้าสุด + เกณฑ์ที่ตกลงกัน', async () => {
  checkFoodReceipt
    .mockResolvedValueOnce(OK(250, { ms: 4000 })) //                  ควรผ่าน → ผ่าน
    .mockResolvedValueOnce(result(CHECK.LOW, { amount: 120, ms: 2000 })) // ควรผ่าน → ถูกบล็อก (ผิด)
    .mockResolvedValueOnce(result(CHECK.NOT_DOC, { reason: 'noDocWords', ms: 3000 })) // ไม่ควรผ่าน → ถูกบล็อก (ถูก)
    .mockResolvedValueOnce(OK(900, { ms: 3000 })) //                  ไม่ควรผ่าน → หลุดผ่าน (ผิด)
    .mockResolvedValueOnce(OK(210, { ms: 3000 })) //                  ยังไม่ระบุ
  await render()
  await pick(file('p1.jpg'), file('p2.jpg'), file('f1.jpg'), file('f2.jpg'), file('u1.jpg'))
  expect(text()).toContain('ตรวจแล้ว 5 รูป')
  expect(text()).not.toContain('ตรวจไม่ได้แล้วปล่อยผ่าน') // ไม่มีรูปแบบนั้น → ไม่ขึ้นบรรทัด "0 รูป"
  expect(text()).not.toContain('ถูกยกเลิก')
  expect(text()).toContain('ยังไม่ได้ระบุ "ควรผ่าน/ควรไม่ผ่าน" อีก 5 รูป')
  expect(text()).toContain('ควรผ่านแต่ถูกบล็อก: –')
  expect(text()).toContain('ไม่ควรผ่านแต่หลุดผ่าน: –')

  await setSelect(expectedSelect('p1.jpg'), 'pass')
  await setSelect(expectedSelect('p2.jpg'), 'pass')
  await setSelect(expectedSelect('f1.jpg'), 'fail')
  await setSelect(expectedSelect('f2.jpg'), 'fail')

  expect(text()).toContain('ควรผ่านแต่ถูกบล็อก: 1/2 (50%)')
  expect(text()).toContain('ไม่ควรผ่านแต่หลุดผ่าน: 1/2 (50%)')
  expect(text()).toContain('ยังไม่ได้ระบุ "ควรผ่าน/ควรไม่ผ่าน" อีก 1 รูป')
  expect(text()).toContain('เวลาเฉลี่ย 3.0 วินาที · ช้าสุด 4.0 วินาที')
  expect(text()).toContain('ควรผ่านแต่ถูกบล็อกไม่เกินประมาณ 1 ใน 10')
  expect(text()).toContain('ถูกบล็อกอย่างน้อยประมาณ 9 ใน 10')

  await setSelect(expectedSelect('u1.jpg'), 'pass')
  expect(text()).not.toContain('ยังไม่ได้ระบุ')
  expect(text()).toContain('ควรผ่านแต่ถูกบล็อก: 1/3 (33%)')
})

test('สัดส่วนปัดเศษแบบปกติ: 2 ใน 3 = 67% (ไม่ใช่ 66%) และ 1 ใน 3 = 33%', async () => {
  checkFoodReceipt
    .mockResolvedValueOnce(result(CHECK.LOW, { amount: 100 }))
    .mockResolvedValueOnce(result(CHECK.UNREADABLE))
    .mockResolvedValueOnce(OK(250))
  await render()
  await pick(file('a.jpg'), file('b.jpg'), file('c.jpg'))
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await setSelect(expectedSelect(name), 'pass')
  expect(text()).toContain('ควรผ่านแต่ถูกบล็อก: 2/3 (67%)')

  // เปลี่ยนทั้งสามเป็น "ควรไม่ผ่าน": a, b ถูกบล็อก (ถูกต้อง) · c ผ่าน = หลุดผ่าน 1 ใน 3
  for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await setSelect(expectedSelect(name), 'fail')
  expect(text()).toContain('ไม่ควรผ่านแต่หลุดผ่าน: 1/3 (33%)')
})

test('ขนาดไฟล์: ปัดเป็น KB (ตัวหาร 1024) มีตัวคั่นหลักพัน', async () => {
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('mid.jpg', 300), new File(['x'.repeat(1500)], 'tiny.jpg', { type: 'image/jpeg' }), file('big.jpg', 2048))
  expect(text()).toContain('300 KB') //   (ถ้าหาร 1000 จะได้ 307)
  expect(text()).toContain('1 KB') //     1,500 ไบต์ = 1.46 KB → ปัดเป็น 1 (ไม่โชว์ทศนิยม)
  expect(text()).not.toContain('1.46')
  expect(text()).toContain('2,048 KB')
})

test('สรุปนับรูปที่ตรวจไม่ได้แล้วปล่อยผ่านแยกไว้', async () => {
  checkFoodReceipt.mockResolvedValueOnce(OK(250)).mockResolvedValueOnce(result(CHECK.SKIPPED, { reason: 'timeout' }))
  await render()
  await pick(file('a.jpg'), file('b.jpg'))
  expect(text()).toContain('ตรวจแล้ว 2 รูป · ตรวจไม่ได้แล้วปล่อยผ่าน 1 รูป')
})

test('คัดลอกสรุป: ส่งตาราง (แท็บคั่น) ไปคลิปบอร์ด + แจ้งผล; คลิปบอร์ดใช้ไม่ได้ก็แจ้งโดยไม่พัง', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  checkFoodReceipt.mockResolvedValueOnce(OK(250, { ms: 3400 })).mockResolvedValueOnce(result(CHECK.NOT_DOC, { reason: 'noDocWords', ms: 1900 }))
  await render()
  expect(button('📋 คัดลอกสรุป (ตาราง)')).toBeUndefined() // ยังไม่มีผล
  await pick(file('a.jpg'), file('b.jpg'))
  await setSelect(expectedSelect('a.jpg'), 'pass')

  await click(button('📋 คัดลอกสรุป (ตาราง)'))
  expect(writeText).toHaveBeenCalledTimes(1)
  expect(writeText.mock.calls[0][0]).toBe([
    'file\texpected\tstatus\tverdict\tamount\tlabel\treason\tseconds',
    'a.jpg\tpass\tok\tpass\t250\tรวมสุทธิ\t\t3.4',
    'b.jpg\t\tnotDoc\tblock\t\t\tnoDocWords\t1.9',
  ].join('\n'))
  expect(text()).toContain('คัดลอกแล้ว — วางลง Excel หรือแชตได้เลย')

  writeText.mockRejectedValue(new Error('denied'))
  await click(button('📋 คัดลอกสรุป (ตาราง)'))
  expect(text()).toContain('คัดลอกไม่สำเร็จ')
  expect(text()).not.toContain('คัดลอกแล้ว')

  delete navigator.clipboard // เบราว์เซอร์ที่ไม่มีคลิปบอร์ด (เว็บไม่ใช่ https ฯลฯ)
  await click(button('📋 คัดลอกสรุป (ตาราง)'))
  expect(text()).toContain('คัดลอกไม่สำเร็จ')
})

test('ล้างผลแล้วข้อความ "คัดลอกแล้ว" ของชุดเก่าไม่โผล่ค้างในชุดใหม่', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('a.jpg'))
  await click(button('📋 คัดลอกสรุป (ตาราง)'))
  expect(text()).toContain('คัดลอกแล้ว')
  await click(button('🗑️ ล้างผล'))
  await pick(file('b.jpg'))
  expect(text()).toContain('b.jpg')
  expect(text()).not.toContain('คัดลอกแล้ว')
})

test('ล้างผลแล้วเลือกชุดใหม่ระหว่างที่ชุดเก่ายังค้างอยู่: ชุดเก่าไม่ไปยุ่งกับชุดใหม่ (ไม่ตรวจรูปที่เหลือของชุดเก่า ไม่ปลดล็อกช่องเลือกไฟล์ก่อนชุดใหม่เสร็จ)', async () => {
  manualChecks()
  await render()
  await pick(file('old1.jpg'), file('old2.jpg'))
  await click(button('⏹ หยุดและล้างผล'))
  await pick(file('new1.jpg')) //                        ชุดใหม่เริ่มตรวจ (calls[1]) ขณะที่ชุดเก่ายังรอผลรูปแรก (calls[0])
  expect(calls).toHaveLength(2)
  expect(calls[1].file.name).toBe('new1.jpg')
  expect(fileInput().disabled).toBe(true)

  await answer(0, OK(250)) //                            ผลของชุดเก่ามาถึงทีหลัง
  expect(calls).toHaveLength(2) //                       รูปที่สองของชุดเก่าไม่ถูกส่งไปตรวจ
  expect(fileInput().disabled).toBe(true) //             ยังล็อกอยู่ เพราะชุดใหม่ยังไม่เสร็จ
  expect(text()).not.toContain('old1.jpg')
  expect(text()).not.toContain('อ่านยอดได้ 250.00') //   ผลชุดเก่าไม่โผล่ในแถวของชุดใหม่

  await answer(1, OK(300))
  expect(fileInput().disabled).toBe(false)
  expect(text()).toContain('อ่านยอดได้ 300.00 บาท ✓')
})

test('ล้างผลแล้วเลือกชุดใหม่ ขณะที่ชุดเก่ามีรูปเดียวค้างอยู่: ผลของชุดเก่าที่มาถึงทีหลังไม่ไปสั่ง "ตรวจเสร็จ" ทับชุดใหม่ (ช่องเลือกไฟล์ยังล็อก ปุ่มยังเป็น "หยุดและล้างผล")', async () => {
  // ชุดเก่ามีรูปเดียว = เป็นรูปสุดท้ายของชุด: ถ้าผลที่มาช้าไม่ถูกทิ้ง ลูปของชุดเก่าจะจบแล้วสั่งปลดล็อกทั้งที่ชุดใหม่ยังตรวจอยู่
  manualChecks()
  await render()
  await pick(file('old.jpg'))
  await click(button('⏹ หยุดและล้างผล'))
  await pick(file('new1.jpg'), file('new2.jpg'))
  expect(calls).toHaveLength(2) //                        calls[1] = new1.jpg (ชุดใหม่) ส่วน calls[0] ยังรอของชุดเก่า
  expect(fileInput().disabled).toBe(true)

  await answer(0, OK(250)) //                             ผลชุดเก่ามาถึงทีหลัง
  expect(fileInput().disabled).toBe(true)
  expect(button('⏹ หยุดและล้างผล')).toBeDefined()
  expect(button('🗑️ ล้างผล')).toBeUndefined()
  expect(text()).not.toContain('old.jpg')

  await answer(1, OK(300)) //                             new1 เสร็จ → ตรวจ new2 ต่อ
  expect(calls).toHaveLength(3)
  expect(fileInput().disabled).toBe(true)
  await answer(2, OK(310))
  expect(fileInput().disabled).toBe(false)
  expect(button('🗑️ ล้างผล')).toBeDefined()
})

test('ล้างผลระหว่างตรวจ: หยุดคิว (รูปที่เหลือไม่ถูกตรวจ) ปล่อยตัวอ่าน คืน object URL และผลที่มาทีหลังถูกทิ้ง', async () => {
  manualChecks()
  await render()
  await pick(file('a.jpg'), file('b.jpg'))
  expect(button('⏹ หยุดและล้างผล')).toBeDefined()
  expect(releaseReceiptChecker).not.toHaveBeenCalled()

  await click(button('⏹ หยุดและล้างผล'))
  expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:thumb-1')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:thumb-2')
  expect(text()).not.toContain('a.jpg')
  expect(fileInput().disabled).toBe(false)

  await answer(0, OK(250)) // ผลของรูปที่ถูกล้างไปแล้ว
  expect(text()).not.toContain('a.jpg')
  expect(text()).not.toContain('อ่านยอดได้')
  expect(calls).toHaveLength(1) // รูปที่สองไม่ถูกส่งไปตรวจ
  expect(button('🗑️ ล้างผล')).toBeUndefined()
})

test('ล้างผลหลังตรวจเสร็จ: ปุ่มเป็น "ล้างผล" เลือกชุดใหม่ได้ ชุดใหม่ไม่ปนกับชุดเก่า', async () => {
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('old.jpg'))
  await click(button('🗑️ ล้างผล'))
  expect(text()).not.toContain('old.jpg')
  expect(text()).not.toContain('ตรวจแล้ว')
  await pick(file('new.jpg'))
  expect(text()).toContain('new.jpg')
  expect(text()).toContain('ตรวจแล้ว 1 รูป')
})

test('เลือกชุดที่สองหลังชุดแรกเสร็จ: ผลต่อท้ายชุดแรก (ไม่ทับ)', async () => {
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('first.jpg'))
  await pick(file('second.jpg'))
  expect(text()).toContain('first.jpg')
  expect(text()).toContain('second.jpg')
  expect(text()).toContain('ตรวจแล้ว 2 รูป')
})

test('ออกจากหน้า (unmount) ระหว่างตรวจ: ปล่อยตัวอ่านและคืน object URL; คิวที่เหลือไม่ถูกตรวจต่อ', async () => {
  manualChecks()
  await render()
  await pick(file('a.jpg'), file('b.jpg'))
  act(() => root.unmount())
  expect(releaseReceiptChecker).toHaveBeenCalledTimes(1)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  await answer(0, OK(250)).catch(() => {})
  expect(calls).toHaveLength(1)
  root = createRoot(container) // afterEach จะ unmount อีกรอบ
})

test('ตัวตรวจคืน null (ถูกยกเลิก) → แถวขึ้น "ถูกยกเลิก" และไม่นับในสรุป; ตัวตรวจโยน error → ถือว่าตรวจไม่ได้ (ปล่อยผ่าน) พร้อมข้อความ error', async () => {
  checkFoodReceipt.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('worker died'))
  await render()
  await pick(file('a.jpg'), file('b.jpg'))
  expect(text()).toContain('ถูกยกเลิก')
  expect(text()).toContain('✅ กดยืนยันได้ — เครื่องนี้ตรวจรูปอัตโนมัติไม่ได้')
  expect(text()).toContain('ข้อผิดพลาด: worker died')
  expect(text()).toContain('เหตุผล: เกิดข้อผิดพลาดที่ไม่คาดคิด → ปล่อยผ่าน (error)')
  expect(text()).toContain('ใช้เวลา –') // ผลสังเคราะห์ไม่มีเวลา → ขีด ไม่ใช่ NaN
  expect(text()).not.toContain('NaN')
  expect(text()).toContain('ตรวจแล้ว 1 รูป') // เฉพาะรูปที่มีผล
})

test('ตัวตรวจ reject ด้วยค่าที่ไม่ใช่ Error (ข้อความเปล่าๆ) ก็แสดงข้อความนั้น ไม่ขึ้น "undefined"', async () => {
  checkFoodReceipt.mockRejectedValueOnce('plain failure')
  await render()
  await pick(file('a.jpg'))
  expect(text()).toContain('ข้อผิดพลาด: plain failure')
  expect(text()).not.toContain('undefined')
})

test('เบราว์เซอร์ไม่มี URL.createObjectURL: ไม่มีรูปตัวอย่างแต่ตรวจต่อได้', async () => {
  delete URL.createObjectURL
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('a.jpg'))
  expect(container.querySelector('img')).toBeNull()
  expect(text()).toContain('อ่านยอดได้ 250.00 บาท ✓')
})

test('เบราว์เซอร์ไม่มี URL.createObjectURL: ล้างผลและออกจากหน้าไม่เรียกคืน URL ที่ไม่เคยสร้าง', async () => {
  delete URL.createObjectURL
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  await pick(file('a.jpg'))
  await click(button('🗑️ ล้างผล'))
  await pick(file('b.jpg'))
  act(() => root.unmount())
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  root = createRoot(container) // afterEach จะ unmount อีกรอบ
})

test('เลือกไฟล์ซ้ำชื่อเดิมได้: หลังเลือกแล้วช่องเลือกไฟล์ถูกเคลียร์ (ไม่ค้างค่า)', async () => {
  checkFoodReceipt.mockResolvedValue(OK(250))
  await render()
  const input = fileInput()
  const valueSetter = jest.fn()
  Object.defineProperty(input, 'value', { set: valueSetter, get: () => 'C:\\fakepath\\a.jpg', configurable: true })
  await pick(file('a.jpg'))
  expect(valueSetter).toHaveBeenCalledWith('')
})

test('ไม่ได้เลือกไฟล์ (กดยกเลิกในหน้าต่างเลือกไฟล์) → ไม่ทำอะไร', async () => {
  await render()
  await pick() // files ว่าง
  expect(checkFoodReceipt).not.toHaveBeenCalled()
  expect(button('🗑️ ล้างผล')).toBeUndefined()
  expect(fileInput().disabled).toBe(false)
})
