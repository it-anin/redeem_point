import { createWorker } from 'tesseract.js'
import { CHECK } from './foodReceipt'
import { ImageDecodeError } from './receiptImage'
import {
  browserCapabilityEnv,
  checkCapability,
  createCrashGuard,
  createReceiptChecker,
  createTesseractEngine,
  checkFoodReceipt,
  preloadReceiptChecker,
  releaseReceiptChecker,
  OCR_ASSETS,
  PHASE,
  CRASH_FLAG_KEY,
  CRASH_FLAG_MAX_AGE_MS,
} from './receiptOcr'

// ⚠️ CRA ตั้ง resetMocks → jest.fn ต้องสร้าง/ตั้งค่าใน "ตัวเทสต์" (ไม่ใช่ระดับไฟล์)
// ตัวห่อนี้ทดสอบด้วยตัวอ่านปลอม — Jest (jsdom) รัน WebAssembly/Worker จริงไม่ได้; ของจริงตรวจในเบราว์เซอร์ (ดู CLAUDE.md หัวข้อทดสอบ)
// tesseract.js ถูกแทนด้วยของปลอมทั้งไฟล์ (ใช้ตรวจแค่ "เราส่งค่าตั้งอะไรให้มัน") — ไม่มีเทสต์ไหนในไฟล์นี้โหลดตัวจริง
jest.mock('tesseract.js', () => ({ createWorker: jest.fn() }))

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  }
}

const RECEIPT_TEXT = 'ยอดสุทธิ 250.00'
const fakeEngine = (over = {}) => ({
  recognize: jest.fn(async () => ({ text: RECEIPT_TEXT, confidence: 90 })),
  terminate: jest.fn(async () => {}),
  ...over,
})

function makeChecker(over = {}) {
  const engine = fakeEngine()
  const storage = memoryStorage()
  const guard = createCrashGuard({ storage })
  const deps = {
    loadEngine: jest.fn(async () => engine),
    prepare: jest.fn(async () => ({ blob: 'BLOB' })),
    capability: () => ({ ok: true }),
    guard,
    ...over,
  }
  return { checker: createReceiptChecker(deps), engine, storage, guard, deps }
}

// ── เครื่องนี้รันตัวตรวจได้ไหม ───────────────────────────────────────────────────────

describe('checkCapability', () => {
  const okEnv = () => ({
    hasWebAssembly: true,
    validateWasm: jest.fn(() => true),
    hasWorker: true,
    hasCanvas: true,
    hasImageDecode: true,
  })

  test('ครบทุกอย่าง + รองรับ SIMD → ใช้ได้', () => {
    expect(checkCapability(okEnv())).toEqual({ ok: true })
  })

  test('ส่งไบต์ทดสอบ SIMD (หัวไฟล์ wasm "\\0asm") ให้ WebAssembly.validate', () => {
    const env = okEnv()
    checkCapability(env)
    const bytes = env.validateWasm.mock.calls[0][0]
    expect(Array.from(bytes.slice(0, 4))).toEqual([0, 97, 115, 109])
  })

  test.each([
    ['ไม่มี WebAssembly', { hasWebAssembly: false }, 'noWasm'],
    ['ไม่มี Worker', { hasWorker: false }, 'noWorker'],
    ['ไม่มี canvas/document', { hasCanvas: false }, 'noImage'],
    ['เปิดรูปไม่ได้เลย', { hasImageDecode: false }, 'noImage'],
    // ⚠️ ตารางนี้ถูกสร้างตอนโหลดไฟล์ — ต้องใช้ฟังก์ชันธรรมดา ไม่ใช่ jest.fn(impl): CRA ตั้ง resetMocks ล้าง impl ของ jest.fn ก่อนทุกเทสต์
    //    (เดิมใช้ jest.fn(() => { throw }) แล้วเทสต์ผ่านเพราะ validate คืน undefined ไม่เคยทดสอบกรณีโยน error จริง — mutation test จับได้)
    ['ไม่รองรับ SIMD', { validateWasm: () => false }, 'noSimd'],
    ['validate โยน error ก็ถือว่าไม่รองรับ', { validateWasm: () => { throw new Error('x') } }, 'noSimd'],
  ])('%s → ใช้ไม่ได้ (%s)', (name, patch, reason) => {
    expect(checkCapability({ ...okEnv(), ...patch })).toEqual({ ok: false, reason })
  })

  // ของจริง: ใช้ WebAssembly.validate ตัวจริงของ Node ที่รันเทสต์ (ต้อง Node 16.4 ขึ้นไปถึงจะรู้จัก SIMD)
  // ไบต์ตรวจ SIMD เพี้ยนไปไบต์เดียว (เคยลองแก้ 98→99 แล้ว validate เป็น false) = "ทุกเครื่อง" ถูกปล่อยผ่านเงียบๆ โดยไม่มีอะไรร้อง
  test('ไบต์ตรวจ SIMD เป็นโมดูล wasm ที่ถูกต้องจริง: WebAssembly.validate ตัวจริงตอบ ok', () => {
    const real = browserCapabilityEnv()
    expect(real.hasWebAssembly).toBe(true)
    // jsdom ไม่มี Worker/canvas จริง → ปลอมสามข้อนั้นเป็น true เพื่อให้ผลขึ้นกับ validate ตัวจริงอย่างเดียว
    expect(checkCapability({ ...real, hasWorker: true, hasCanvas: true, hasImageDecode: true })).toEqual({ ok: true })
  })

  test('ตัวตรวจ wasm ของจริงแยกแยะได้: ไบต์มั่ว = false, โมดูลว่างที่ถูกต้อง = true (ไม่ใช่ฟังก์ชันที่ตอบ true เสมอ)', () => {
    const { validateWasm } = browserCapabilityEnv()
    expect(validateWasm(new Uint8Array([1, 2, 3, 4]))).toBe(false)
    expect(validateWasm(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))).toBe(true) // หัวไฟล์ wasm เปล่าๆ ที่ถูกต้อง
    // และเมื่อ validate ตอบ false จริง ผลรวมต้องเป็น noSimd (ไม่ใช่ ok)
    const real = browserCapabilityEnv()
    const noSimdEngine = { ...real, hasWorker: true, hasCanvas: true, hasImageDecode: true, validateWasm: () => false }
    expect(checkCapability(noSimdEngine)).toEqual({ ok: false, reason: 'noSimd' })
  })

  test('สภาพแวดล้อมจริงของ jsdom (ไม่มี Worker) → noWorker โดยไม่โยน error', () => {
    expect(checkCapability(browserCapabilityEnv())).toEqual({ ok: false, reason: 'noWorker' })
  })
})

// ── ตัวอ่านจริง: ตั้งค่า Tesseract.js ──────────────────────────────────────────────────

describe('createTesseractEngine', () => {
  test('ส่งค่าตั้งให้ createWorker: ภาษาไทย+อังกฤษ, OEM LSTM (1), ไฟล์จากเว็บเราเอง, ไม่ใช้แคช IndexedDB', async () => {
    const worker = {
      recognize: jest.fn(async () => ({ data: { text: 'ยอดสุทธิ 250.00', confidence: 88 } })),
      terminate: jest.fn(async () => {}),
    }
    createWorker.mockResolvedValue(worker)
    const engine = await createTesseractEngine()
    expect(createWorker).toHaveBeenCalledTimes(1)
    expect(createWorker).toHaveBeenCalledWith(['tha', 'eng'], 1, {
      workerPath: OCR_ASSETS.workerPath,
      corePath: OCR_ASSETS.corePath,
      langPath: OCR_ASSETS.langPath,
      cacheMethod: 'none',
      errorHandler: expect.any(Function), // ดูเทสต์ "ล้มเหลวทันที" ด้านล่าง
    })
    expect(await engine.recognize('BLOB')).toEqual({ text: 'ยอดสุทธิ 250.00', confidence: 88 })
    expect(worker.recognize).toHaveBeenCalledWith('BLOB')
    await engine.terminate()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  test('สร้าง worker ไม่สำเร็จ → โยน error ออกไป (ตัวตรวจจะนับเป็น "โหลดล้มเหลว")', async () => {
    createWorker.mockRejectedValue(new Error('failed to fetch worker'))
    await expect(createTesseractEngine()).rejects.toThrow('failed to fetch worker')
  })

  // ของจริง (ตรวจใน Chromium): ไฟล์ภาษาโหลดไม่สำเร็จ → tesseract.js ไม่ reject promise ของ createWorker เลย (ค้างตลอดไป) แต่เรียก errorHandler
  // เทสต์นี้จำลองแบบเดียวกัน: createWorker ไม่เคยตอบ + errorHandler ถูกเรียก → ต้องล้มเหลวทันที (ไม่ใช่รอเพดานเวลา)
  const hangingCreateWorker = () => {
    const captured = {}
    createWorker.mockImplementation((_langs, _oem, options) => {
      captured.errorHandler = options.errorHandler
      return new Promise(() => {}) // ไม่ resolve ไม่ reject
    })
    return captured
  }
  const untilHandlerReady = async (captured) => {
    for (let i = 0; i < 20 && !captured.errorHandler; i += 1) await Promise.resolve()
    expect(captured.errorHandler).toEqual(expect.any(Function))
  }

  test('ตัวอ่านโหลดไม่เสร็จแต่แจ้ง error ผ่าน errorHandler (ข้อความเป็นสตริง) → ล้มเหลวทันที เป็น Error ที่มีข้อความนั้น', async () => {
    const captured = hangingCreateWorker()
    const pending = createTesseractEngine()
    await untilHandlerReady(captured)
    captured.errorHandler('Error: Network error while fetching tha.traineddata.gz. Response code: 404')
    const err = await pending.catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('Error: Network error while fetching tha.traineddata.gz. Response code: 404')
  })

  test('errorHandler ได้รับ Error อยู่แล้ว → ส่งต่อตัวเดิม (ไม่ห่อซ้ำจนข้อความเพี้ยน)', async () => {
    const captured = hangingCreateWorker()
    const pending = createTesseractEngine()
    await untilHandlerReady(captured)
    const original = new Error('initialize failed')
    captured.errorHandler(original)
    const err = await pending.catch((e) => e)
    expect(err).toBe(original)
  })

  test('สร้างสำเร็จแล้ว error ที่แจ้งมาทีหลัง (เช่น อ่านรูปล้ม) ไม่ทำให้อะไรพังและไม่เกิด unhandled rejection; ตัวอ่านยังใช้ได้', async () => {
    const worker = {
      recognize: jest.fn(async () => ({ data: { text: 'ok', confidence: 90 } })),
      terminate: jest.fn(async () => {}),
    }
    let handler
    createWorker.mockImplementation(async (_l, _o, options) => {
      handler = options.errorHandler
      return worker
    })
    const engine = await createTesseractEngine()
    expect(() => handler('Error: something later')).not.toThrow()
    // รอรอบ event loop ให้ unhandled rejection (ถ้ามี) โผล่ — Jest ทำให้เทสต์ล้มเองเมื่อมี unhandled rejection (ตรวจแล้ว: process.on('unhandledRejection') ในเทสต์ไม่ถูกเรียก แต่ตัวเทสต์ล้ม)
    await new Promise((r) => setTimeout(r, 0))
    expect(await engine.recognize('BLOB')).toEqual({ text: 'ok', confidence: 90 })
  })
})

// ── ร่องรอย "ครั้งก่อนค้าง/ล่ม" ─────────────────────────────────────────────────────

describe('createCrashGuard', () => {
  test('begin เขียนเวลาลงที่เก็บ · จบงานแล้วลบ · เรียกจบซ้ำไม่เกิดอะไร', () => {
    const storage = memoryStorage()
    const guard = createCrashGuard({ storage, now: () => 1000 })
    const end = guard.begin()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBe('1000')
    end()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
    end()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })

  test('งานซ้อนกัน: ลบร่องรอยเมื่อ "ทุกงาน" จบ — และจบงานเดิมซ้ำไม่ไปปิดงานของคนอื่น', () => {
    const storage = memoryStorage()
    const guard = createCrashGuard({ storage })
    const endA = guard.begin()
    const endB = guard.begin()
    endA()
    expect(storage.getItem(CRASH_FLAG_KEY)).not.toBeNull()
    endA() // ซ้ำ — ต้องไม่นับเป็นการจบของ B
    expect(storage.getItem(CRASH_FLAG_KEY)).not.toBeNull()
    endB()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })

  test('งานซ้อนกัน: เขียนเวลาตอนเริ่มงานแรกครั้งเดียว (เวลาของงานที่เริ่มก่อนสุด) ไม่เขียนทับตอนงานถัดไปเริ่ม', () => {
    const storage = memoryStorage()
    const setItem = jest.spyOn(storage, 'setItem')
    let t = 1000
    const guard = createCrashGuard({ storage, now: () => t })
    guard.begin()
    t = 2000
    guard.begin()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBe('1000')
    expect(setItem).toHaveBeenCalledTimes(1)
  })

  test('เจอร่องรอยใหม่ของครั้งก่อน → true ครั้งเดียว (เก็บกวาดทิ้ง)', () => {
    const storage = memoryStorage({ [CRASH_FLAG_KEY]: '5000' })
    const guard = createCrashGuard({ storage, now: () => 6000 })
    expect(guard.consumeResidue()).toBe(true)
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
    expect(guard.consumeResidue()).toBe(false)
  })

  test('ร่องรอยเก่าเกินกำหนด/ค่าเพี้ยน/ไม่มี → false (และเก็บกวาดทิ้ง)', () => {
    const now = 10 * CRASH_FLAG_MAX_AGE_MS
    // 'Infinity' = ค่าเพี้ยนที่ "ดูเป็นตัวเลข" (Number('Infinity') ผ่านการเทียบอายุ ถ้าไม่เช็คว่าเป็นจำนวนจำกัด)
    for (const raw of [String(now - CRASH_FLAG_MAX_AGE_MS), String(now - CRASH_FLAG_MAX_AGE_MS - 1), 'abc', '', 'Infinity']) {
      const storage = memoryStorage({ [CRASH_FLAG_KEY]: raw })
      expect(createCrashGuard({ storage, now: () => now }).consumeResidue()).toBe(false)
      expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
    }
    expect(createCrashGuard({ storage: memoryStorage(), now: () => now }).consumeResidue()).toBe(false)
  })

  test('ที่เก็บว่าง + นาฬิกาเพิ่งเริ่ม (เลขเวลาเล็กกว่าอายุสูงสุด) → ยัง false: "ไม่มีร่องรอย" ต้องไม่ถูกอ่านเป็นเวลา 0', () => {
    // Number(null) = 0 → ถ้าไม่ดักก่อน "ไม่มีค่า" จะกลายเป็นร่องรอยอายุ 1 วินาทีเมื่อ now() เล็ก (ในแอปจริง now() = epoch ใหญ่เสมอ แต่ตรรกะต้องไม่พึ่งเรื่องนั้น)
    expect(createCrashGuard({ storage: memoryStorage(), now: () => 1000 }).consumeResidue()).toBe(false)
    expect(createCrashGuard({ storage: null, now: () => 1000 }).consumeResidue()).toBe(false)
  })

  test('ขอบอายุ: เก่ากว่ากำหนด 1 มิลลิวินาทีไม่นับ, ใหม่กว่า 1 มิลลิวินาทีนับ', () => {
    const now = 10 * CRASH_FLAG_MAX_AGE_MS
    const fresh = memoryStorage({ [CRASH_FLAG_KEY]: String(now - CRASH_FLAG_MAX_AGE_MS + 1) })
    expect(createCrashGuard({ storage: fresh, now: () => now }).consumeResidue()).toBe(true)
  })

  test('งานของ "เราเอง" ที่กำลังทำอยู่ ไม่ใช่ร่องรอยของครั้งก่อน', () => {
    const storage = memoryStorage()
    const guard = createCrashGuard({ storage })
    guard.begin()
    expect(guard.consumeResidue()).toBe(false)
    expect(storage.getItem(CRASH_FLAG_KEY)).not.toBeNull() // และไม่ลบร่องรอยของงานที่กำลังทำ
  })

  test('clear ล้างร่องรอย (หน้าปิดตามปกติ)', () => {
    const storage = memoryStorage({ [CRASH_FLAG_KEY]: '1' })
    createCrashGuard({ storage }).clear()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })

  test('ที่เก็บพัง (โหมดส่วนตัว/ไม่มี) ไม่ทำให้อะไรโยน error', () => {
    const broken = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
      removeItem: () => { throw new Error('denied') },
    }
    for (const storage of [broken, null, undefined]) {
      const guard = createCrashGuard({ storage })
      expect(() => guard.begin()()).not.toThrow()
      expect(guard.consumeResidue()).toBe(false)
      expect(() => guard.clear()).not.toThrow()
    }
  })
})

// ── ตัวตรวจ: ทางปกติ ──────────────────────────────────────────────────────────────────

describe('createReceiptChecker — ทางปกติ', () => {
  test('ตรวจครั้งแรก: โหลดตัวอ่าน → อ่าน → ได้ผล พร้อมข้อความดิบ/ความมั่นใจ/เวลา และแจ้งขั้นตอน loading → reading', async () => {
    const { checker, engine, deps } = makeChecker()
    const phases = []
    const r = await checker.check('FILE', { minAmount: 200, onPhase: (p) => phases.push(p) })
    expect(r).toMatchObject({ status: CHECK.OK, amount: 250, minAmount: 200, text: RECEIPT_TEXT, confidence: 90 })
    expect(typeof r.ms).toBe('number')
    expect(deps.prepare).toHaveBeenCalledWith('FILE')
    expect(engine.recognize).toHaveBeenCalledWith('BLOB')
    expect(phases).toEqual([PHASE.LOADING, PHASE.READING])
  })

  test('ms = เวลาที่ใช้จริงตั้งแต่เริ่มตรวจจนได้ผล (วัดจากนาฬิกาที่ฉีดเข้าไป)', async () => {
    let t = 1000
    const { checker } = makeChecker({ now: () => (t += 50) }) // เรียกสองครั้งต่อการตรวจ: ตอนเริ่ม (1050) กับตอนจบ (1100)
    expect((await checker.check('A')).ms).toBe(50)
  })

  test('ตรวจครั้งที่สอง: ใช้ตัวอ่านเดิม (โหลดครั้งเดียว) และไม่แจ้ง loading', async () => {
    const { checker, deps } = makeChecker()
    await checker.check('A')
    const phases = []
    await checker.check('B', { onPhase: (p) => phases.push(p) })
    expect(deps.loadEngine).toHaveBeenCalledTimes(1)
    expect(phases).toEqual([PHASE.READING])
  })

  test('เกณฑ์ที่ส่งมาถูกใช้ตัดสิน: ยอด 250 ผ่านที่เกณฑ์ 200 แต่ต่ำกว่าที่เกณฑ์ 300', async () => {
    const { checker } = makeChecker()
    expect((await checker.check('A', { minAmount: 200 })).status).toBe(CHECK.OK)
    const low = await checker.check('A', { minAmount: 300 })
    expect(low).toMatchObject({ status: CHECK.LOW, amount: 250, minAmount: 300 })
  })

  test('ส่งค่าความมั่นใจของ OCR ต่อให้ตัวตัดสิน (ขยะ + ความมั่นใจต่ำ = อ่านไม่ได้)', async () => {
    const engine = fakeEngine({ recognize: jest.fn(async () => ({ text: 'Yn thet by Vt 0 Bue we', confidence: 40 })) })
    const { checker } = makeChecker({ loadEngine: jest.fn(async () => engine) })
    const r = await checker.check('A')
    expect(r).toMatchObject({ status: CHECK.UNREADABLE, reason: 'lowConfidence', confidence: 40 })
  })

  test('callback แจ้งขั้นตอนโยน error ไม่ทำให้การตรวจพัง', async () => {
    const { checker } = makeChecker()
    const r = await checker.check('A', {
      onPhase: () => {
        throw new Error('ui bug')
      },
    })
    expect(r.status).toBe(CHECK.OK)
  })
})

// ── ตัวตรวจ: เครื่องรันไม่ได้ / ตัวตรวจพังเอง → ปล่อยผ่าน (ง.) ───────────────────────────

describe('createReceiptChecker — ปล่อยผ่าน (ง.) เมื่อตัวตรวจมีปัญหาเอง', () => {
  test.each(['noWasm', 'noWorker', 'noImage', 'noSimd'])('เครื่องรันไม่ได้ (%s) → ปล่อยผ่านทันที ไม่โหลด ไม่เปิดรูป', async (reason) => {
    const { checker, deps } = makeChecker({ capability: () => ({ ok: false, reason }) })
    const r = await checker.check('A', { minAmount: 200 })
    expect(r).toMatchObject({ status: CHECK.SKIPPED, reason, amount: null, minAmount: 200 })
    expect(deps.loadEngine).not.toHaveBeenCalled()
    expect(deps.prepare).not.toHaveBeenCalled()
  })

  test('อ่านเกินเวลา → ปล่อยผ่าน + ทิ้งตัวอ่านที่ค้าง (ครั้งหน้าโหลดใหม่)', async () => {
    const stuck = fakeEngine({ recognize: jest.fn(() => new Promise(() => {})) })
    const loadEngine = jest.fn().mockResolvedValueOnce(stuck).mockResolvedValueOnce(fakeEngine())
    const { checker } = makeChecker({ loadEngine, recognizeTimeoutMs: 20 })
    const r = await checker.check('A')
    expect(r).toMatchObject({ status: CHECK.SKIPPED, reason: 'timeout' })
    await tick(5)
    expect(stuck.terminate).toHaveBeenCalledTimes(1)
    expect((await checker.check('B')).status).toBe(CHECK.OK)
    expect(loadEngine).toHaveBeenCalledTimes(2)
  })

  test('อ่านแล้วเกิด error ที่ไม่คาดคิด → ปล่อยผ่าน (เก็บข้อความ error ไว้ดูในหน้าทดสอบ) + ทิ้งตัวอ่าน', async () => {
    const broken = fakeEngine({ recognize: jest.fn(async () => { throw new Error('wasm abort') }) })
    const { checker } = makeChecker({ loadEngine: jest.fn(async () => broken) })
    const r = await checker.check('A')
    expect(r).toMatchObject({ status: CHECK.SKIPPED, reason: 'error', error: 'wasm abort' })
    await tick(5)
    expect(broken.terminate).toHaveBeenCalledTimes(1)
  })

  test('ตัวตัดสินเองโยน error (บั๊กของเรา) → ปล่อยผ่าน ไม่บล็อกพนักงาน', async () => {
    const { checker } = makeChecker({ analyze: () => { throw new Error('bug in rules') } })
    const r = await checker.check('A')
    expect(r).toMatchObject({ status: CHECK.SKIPPED, reason: 'error', error: 'bug in rules' })
  })

  test('เปิดรูปไม่ได้ (ImageDecodeError) → ไม่ปล่อยผ่าน: ข. "undecodable" และไม่เสียเวลาโหลดตัวอ่าน', async () => {
    const { checker, deps } = makeChecker({ prepare: jest.fn(async () => { throw new ImageDecodeError('เปิดไฟล์รูปไม่ได้') }) })
    const r = await checker.check('A', { minAmount: 200 })
    expect(r).toMatchObject({ status: CHECK.NOT_DOC, reason: 'undecodable', amount: null })
    expect(deps.loadEngine).not.toHaveBeenCalled()
  })

  test('เตรียมรูปพังด้วยเหตุอื่น (เช่น หน่วยความจำ) → ปล่อยผ่าน ไม่ใช่ความผิดของรูป', async () => {
    const { checker } = makeChecker({ prepare: jest.fn(async () => { throw new Error('out of memory') }) })
    expect(await checker.check('A')).toMatchObject({ status: CHECK.SKIPPED, reason: 'error', error: 'out of memory' })
  })

  test('เตรียมรูปค้างเกินเวลา → ปล่อยผ่าน', async () => {
    const { checker } = makeChecker({ prepare: jest.fn(() => new Promise(() => {})), prepareTimeoutMs: 20 })
    expect(await checker.check('A')).toMatchObject({ status: CHECK.SKIPPED, reason: 'timeout' })
  })
})

// ── โหลดตัวตรวจล้มเหลว: ครั้งแรกให้ลองใหม่ ครั้งที่สองติดกันปล่อยผ่าน ──────────────────────────

describe('createReceiptChecker — โหลดตัวตรวจล้มเหลว', () => {
  test('ครั้งแรก = LOAD_FAILED (ให้กด "ตรวจอีกครั้ง"), ครั้งที่สองติดกัน = ปล่อยผ่าน (ง.)', async () => {
    const loadEngine = jest.fn(async () => { throw new Error('network') })
    const { checker } = makeChecker({ loadEngine })
    const first = await checker.check('A', { minAmount: 200 })
    expect(first).toMatchObject({ status: CHECK.LOAD_FAILED, reason: 'load', error: 'network', amount: null })
    const second = await checker.check('A', { minAmount: 200 })
    expect(second).toMatchObject({ status: CHECK.SKIPPED, reason: 'loadFailed', error: 'network' })
    expect(loadEngine).toHaveBeenCalledTimes(2) // ลองโหลดใหม่จริงทุกครั้ง ไม่ใช้ผลล้มเหลวที่จำไว้
  })

  test('โหลดสำเร็จคั่นกลาง = เริ่มนับใหม่: ล้ม → สำเร็จ → ล้ม ยังเป็น LOAD_FAILED (ไม่ใช่ปล่อยผ่าน)', async () => {
    const loadEngine = jest
      .fn()
      .mockRejectedValueOnce(new Error('net 1'))
      .mockResolvedValueOnce(fakeEngine())
      .mockRejectedValueOnce(new Error('net 2'))
    const { checker } = makeChecker({ loadEngine })
    expect((await checker.check('A')).status).toBe(CHECK.LOAD_FAILED)
    expect((await checker.check('A')).status).toBe(CHECK.OK)
    checker.release() // ทิ้งตัวอ่านเดิม เพื่อให้ครั้งต่อไปต้องโหลดใหม่
    expect((await checker.check('A')).status).toBe(CHECK.LOAD_FAILED)
  })

  test('โหลดเกินเวลา = ล้มเหลว; ถ้าโหลดเสร็จทีหลังต้องถูกปิดทิ้ง (ไม่รั่ว)', async () => {
    const late = deferred()
    const engine = fakeEngine()
    const { checker } = makeChecker({ loadEngine: jest.fn(() => late.promise), loadTimeoutMs: 20 })
    const r = await checker.check('A')
    expect(r).toMatchObject({ status: CHECK.LOAD_FAILED, reason: 'load', error: 'timeout' })
    late.resolve(engine)
    await tick(5)
    expect(engine.terminate).toHaveBeenCalledTimes(1)
  })

  test('preload ที่ล้มเหลวไม่นับเป็นการโหลดล้มเหลว: ครั้งแรกที่ตรวจจริงยังได้ "ตรวจอีกครั้ง" ไม่ใช่ปล่อยผ่าน', async () => {
    const loadEngine = jest.fn().mockRejectedValueOnce(new Error('net 1')).mockRejectedValueOnce(new Error('net 2'))
    const { checker } = makeChecker({ loadEngine })
    checker.preload()
    await tick(5)
    expect((await checker.check('A')).status).toBe(CHECK.LOAD_FAILED)
  })

  test('preload ล้มเหลวแล้วตรวจจริงตอนเครือข่ายกลับมา → ผ่านปกติ (โหลดใหม่เอง)', async () => {
    const loadEngine = jest.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValueOnce(fakeEngine())
    const { checker } = makeChecker({ loadEngine })
    checker.preload()
    await tick(5)
    expect((await checker.check('A')).status).toBe(CHECK.OK)
    expect(loadEngine).toHaveBeenCalledTimes(2)
  })
})

// ── preload / release ─────────────────────────────────────────────────────────────

describe('createReceiptChecker — preload / release', () => {
  test('preload เริ่มโหลดล่วงหน้าครั้งเดียว (เรียกซ้ำไม่โหลดซ้ำ) และตอนตรวจใช้ตัวที่โหลดไว้', async () => {
    const { checker, deps } = makeChecker()
    checker.preload()
    checker.preload()
    await tick(5)
    expect(deps.loadEngine).toHaveBeenCalledTimes(1)
    const phases = []
    await checker.check('A', { onPhase: (p) => phases.push(p) })
    expect(deps.loadEngine).toHaveBeenCalledTimes(1)
    expect(phases).toEqual([PHASE.READING]) // โหลดเสร็จก่อนแล้ว ไม่ต้องขึ้น "กำลังโหลด"
  })

  test('เครื่องรันไม่ได้ → preload ไม่โหลดอะไร', async () => {
    const { checker, deps } = makeChecker({ capability: () => ({ ok: false, reason: 'noSimd' }) })
    checker.preload()
    await tick(5)
    expect(deps.loadEngine).not.toHaveBeenCalled()
  })

  test('release ปิดตัวอ่านที่โหลดไว้ (คืนหน่วยความจำ) และครั้งต่อไปโหลดใหม่ได้', async () => {
    const { checker, engine, deps } = makeChecker()
    await checker.check('A')
    checker.release()
    await tick(5)
    expect(engine.terminate).toHaveBeenCalledTimes(1)
    await checker.check('B')
    expect(deps.loadEngine).toHaveBeenCalledTimes(2)
  })

  test('release ตอน preload ยังโหลดไม่เสร็จ → ตัวอ่านที่โหลดเสร็จทีหลังถูกปิดทิ้ง', async () => {
    const load = deferred()
    const engine = fakeEngine()
    const { checker } = makeChecker({ loadEngine: jest.fn(() => load.promise) })
    checker.preload()
    checker.release()
    load.resolve(engine)
    await tick(5)
    expect(engine.terminate).toHaveBeenCalledTimes(1)
  })

  test('release โดยไม่มีอะไรทำอยู่ ไม่โยน error', () => {
    const { checker } = makeChecker()
    expect(() => checker.release()).not.toThrow()
  })
})

// ── รูปใหม่มาแทน / ปิดโมดัลกลางทาง ───────────────────────────────────────────────────

describe('createReceiptChecker — ยกเลิกงานที่ค้าง', () => {
  test('รูปใหม่มาแทนตอนกำลังอ่าน: งานเดิมได้ null, ตัวอ่านที่ยุ่งอยู่ถูกทิ้ง, งานใหม่ใช้ตัวอ่านใหม่', async () => {
    const slow = deferred()
    const engine1 = fakeEngine({ recognize: jest.fn(() => slow.promise) })
    const engine2 = fakeEngine()
    const loadEngine = jest.fn().mockResolvedValueOnce(engine1).mockResolvedValueOnce(engine2)
    const analyze = jest.fn(() => ({ status: CHECK.OK, amount: 250, minAmount: 200, label: 'x', reason: null }))
    const { checker } = makeChecker({ loadEngine, analyze })

    const reading = deferred()
    const first = checker.check('A', { onPhase: (p) => p === PHASE.READING && reading.resolve() })
    await reading.promise
    const second = checker.check('B')

    expect(await first).toBeNull()
    expect((await second).status).toBe(CHECK.OK)
    expect(engine1.terminate).toHaveBeenCalledTimes(1)
    expect(loadEngine).toHaveBeenCalledTimes(2)
    expect(engine2.recognize).toHaveBeenCalledTimes(1)
    expect(analyze).toHaveBeenCalledTimes(1) // งานที่ถูกยกเลิกไม่ถูกตัดสิน

    slow.resolve({ text: 'late', confidence: 1 }) // ผลที่มาช้าของงานเดิมต้องไม่ทำอะไร
    await tick(5)
    expect(analyze).toHaveBeenCalledTimes(1)
  })

  test('รูปใหม่มาแทนตอนยังโหลดตัวอ่านอยู่: งานเดิมได้ null, ไม่โหลดซ้ำ, ไม่ทิ้งตัวอ่านที่กำลังโหลด', async () => {
    const load = deferred()
    const engine = fakeEngine()
    const loadEngine = jest.fn(() => load.promise)
    const { checker } = makeChecker({ loadEngine })

    const loading = deferred()
    const first = checker.check('A', { onPhase: (p) => p === PHASE.LOADING && loading.resolve() })
    await loading.promise
    const second = checker.check('B')
    expect(await first).toBeNull()

    load.resolve(engine)
    expect((await second).status).toBe(CHECK.OK)
    expect(loadEngine).toHaveBeenCalledTimes(1)
    expect(engine.terminate).not.toHaveBeenCalled()
  })

  test('ปิดโมดัลตอนกำลังอ่าน: งานได้ null ทันที (ไม่รอเกินเวลา), ตัวอ่านถูกทิ้ง, เปิดใหม่ตรวจได้ปกติ', async () => {
    const stuck = fakeEngine({ recognize: jest.fn(() => new Promise(() => {})) })
    const loadEngine = jest.fn().mockResolvedValueOnce(stuck).mockResolvedValueOnce(fakeEngine())
    const { checker } = makeChecker({ loadEngine, recognizeTimeoutMs: 60_000 })

    const reading = deferred()
    const first = checker.check('A', { onPhase: (p) => p === PHASE.READING && reading.resolve() })
    await reading.promise
    checker.release()
    expect(await first).toBeNull()
    await tick(5)
    expect(stuck.terminate).toHaveBeenCalledTimes(1)

    expect((await checker.check('B')).status).toBe(CHECK.OK)
    expect(loadEngine).toHaveBeenCalledTimes(2)
  })

  test('ปิดโมดัลตอนกำลังเตรียมรูป (เปิด/ย่อรูปยังไม่เสร็จ): งานได้ null ทันที และไม่ไปโหลดตัวอ่านต่อ', async () => {
    const { checker, deps } = makeChecker({ prepare: jest.fn(() => new Promise(() => {})), prepareTimeoutMs: 60_000 })
    const pending = checker.check('A')
    await tick(5)
    checker.release()
    expect(await pending).toBeNull()
    await tick(5)
    expect(deps.loadEngine).not.toHaveBeenCalled()
  })

  test('รูปใหม่มาแทนแล้วค่อยปิดโมดัล: งานใหม่ต้องถูกยกเลิกด้วย (หลังงานเก่าจบ ระบบยังต้องรู้จักงานล่าสุด)', async () => {
    const stuck1 = fakeEngine({ recognize: jest.fn(() => new Promise(() => {})) })
    const stuck2 = fakeEngine({ recognize: jest.fn(() => new Promise(() => {})) })
    const loadEngine = jest.fn().mockResolvedValueOnce(stuck1).mockResolvedValueOnce(stuck2)
    const { checker } = makeChecker({ loadEngine, recognizeTimeoutMs: 60_000 })

    const reading1 = deferred()
    const first = checker.check('A', { onPhase: (p) => p === PHASE.READING && reading1.resolve() })
    await reading1.promise
    const reading2 = deferred()
    const second = checker.check('B', { onPhase: (p) => p === PHASE.READING && reading2.resolve() })
    expect(await first).toBeNull() // งานเก่าจบก่อน — ตอนนี้ส่วน finally ของงานเก่าทำงานแล้ว
    await reading2.promise
    checker.release()
    expect(await second).toBeNull() // ถ้างานใหม่หลุดการติดตาม จะค้างจนครบ 60 วินาที (เทสต์หมดเวลา)
    await tick(5)
    expect(stuck2.terminate).toHaveBeenCalledTimes(1)
  })

  test('ยกเลิกระหว่างโหลด → ไม่แจ้งขั้น "กำลังอ่าน" ให้งานที่ถูกยกเลิก (หน้าจอไม่ควรได้ callback ของงานที่ตายแล้ว)', async () => {
    const load = deferred()
    const { checker } = makeChecker({ loadEngine: jest.fn(() => load.promise) })
    const phases = []
    const loading = deferred()
    const first = checker.check('A', {
      onPhase: (p) => {
        phases.push(p)
        if (p === PHASE.LOADING) loading.resolve()
      },
    })
    await loading.promise
    checker.release()
    load.resolve(fakeEngine()) // ตัวอ่านโหลดเสร็จหลังถูกยกเลิก
    expect(await first).toBeNull()
    await tick(5)
    expect(phases).toEqual([PHASE.LOADING])
  })

  test('ยกเลิกระหว่างโหลดไม่ใช่ "โหลดสำเร็จ": ตัวนับโหลดล้มเหลวติดกันต้องไม่ถูกล้าง', async () => {
    const stalled = deferred()
    const loadEngine = jest
      .fn()
      .mockRejectedValueOnce(new Error('net 1')) //  ครั้งที่ 1: ล้มเหลว (นับ 1)
      .mockReturnValueOnce(stalled.promise) //        ครั้งที่ 2: ค้างอยู่แล้วถูกยกเลิก (ไม่ใช่สำเร็จ ไม่ใช่ล้มเหลว)
      .mockRejectedValueOnce(new Error('net 3')) //  ครั้งที่ 3: ล้มเหลวอีก → นับ 2 → ปล่อยผ่าน
    const { checker } = makeChecker({ loadEngine })
    expect((await checker.check('A')).status).toBe(CHECK.LOAD_FAILED)

    const loading = deferred()
    const second = checker.check('B', { onPhase: (p) => p === PHASE.LOADING && loading.resolve() })
    await loading.promise
    checker.release()
    expect(await second).toBeNull()

    expect(await checker.check('C')).toMatchObject({ status: CHECK.SKIPPED, reason: 'loadFailed' })
  })

  test('ยกเลิกแล้วไม่เหลือ timer ค้าง (งานถัดไปไม่โดนเวลาของงานเดิมรบกวน)', async () => {
    const stuck = fakeEngine({ recognize: jest.fn(() => new Promise(() => {})) })
    const loadEngine = jest.fn().mockResolvedValueOnce(stuck).mockResolvedValueOnce(fakeEngine())
    const { checker } = makeChecker({ loadEngine, recognizeTimeoutMs: 30 })
    const reading = deferred()
    const first = checker.check('A', { onPhase: (p) => p === PHASE.READING && reading.resolve() })
    await reading.promise
    const second = checker.check('B')
    expect(await first).toBeNull()
    expect((await second).status).toBe(CHECK.OK)
    await tick(60) // เลยเวลาของงานเดิมไปแล้ว — ผลของงานใหม่ต้องไม่ถูกแตะ
    expect(stuck.terminate).toHaveBeenCalledTimes(1)
  })
})

// ── ร่องรอยกันล่มซ้ำ ──────────────────────────────────────────────────────────────

describe('createReceiptChecker — ครั้งก่อนไม่จบ (ล่ม/ถูกฆ่า) → ปล่อยผ่านหนึ่งครั้ง', () => {
  test('เจอร่องรอยใหม่ตอนเริ่มตรวจ → ปล่อยผ่าน (ไม่โหลดอะไร) แล้วครั้งต่อไปตรวจปกติ', async () => {
    const { checker, storage, deps } = makeChecker()
    storage.setItem(CRASH_FLAG_KEY, String(Date.now() - 1000))
    const first = await checker.check('A')
    expect(first).toMatchObject({ status: CHECK.SKIPPED, reason: 'previousCrash' })
    expect(deps.loadEngine).not.toHaveBeenCalled()
    expect((await checker.check('A')).status).toBe(CHECK.OK)
  })

  test('preload เจอร่องรอย → ไม่โหลด และการตรวจครั้งถัดไปปล่อยผ่านหนึ่งครั้ง (ไม่วนล่มตั้งแต่เปิดกล่องยืนยัน)', async () => {
    const { checker, storage, deps } = makeChecker()
    storage.setItem(CRASH_FLAG_KEY, String(Date.now() - 1000))
    checker.preload()
    await tick(5)
    expect(deps.loadEngine).not.toHaveBeenCalled()
    checker.preload() // เปิดกล่องซ้ำ ก็ยังไม่โหลด
    expect(deps.loadEngine).not.toHaveBeenCalled()
    expect(await checker.check('A')).toMatchObject({ status: CHECK.SKIPPED, reason: 'previousCrash' })
    expect((await checker.check('A')).status).toBe(CHECK.OK)
  })

  test('ร่องรอยถูกเก็บกวาดครั้งเดียว: preload ซ้ำไม่ไปอ่าน/ลบที่เก็บอีก (กันลบร่องรอยของงานที่กำลังทำอยู่ในแท็บอื่น)', () => {
    const storage = memoryStorage({ [CRASH_FLAG_KEY]: String(Date.now() - 1000) })
    const guard = createCrashGuard({ storage })
    const consume = jest.spyOn(guard, 'consumeResidue')
    const { checker } = makeChecker({ guard })
    checker.preload()
    expect(consume).toHaveBeenCalledTimes(1)
    storage.setItem(CRASH_FLAG_KEY, String(Date.now())) // แท็บอื่นเพิ่งเริ่มงานของเขา
    checker.preload()
    checker.preload()
    expect(consume).toHaveBeenCalledTimes(1)
    expect(storage.getItem(CRASH_FLAG_KEY)).not.toBeNull()
  })

  test('งานโหลด/อ่านของ "เราเอง" ไม่ถูกนับเป็นร่องรอยของครั้งก่อน (preload แล้วเลือกรูปทันที)', async () => {
    const load = deferred()
    const { checker } = makeChecker({ loadEngine: jest.fn(() => load.promise) })
    checker.preload() // กำลังโหลด = มีร่องรอยของเราเองในที่เก็บ
    const pending = checker.check('A')
    load.resolve(fakeEngine())
    expect((await pending).status).toBe(CHECK.OK)
  })

  test('ตอนกำลังอ่านมีร่องรอยอยู่ในที่เก็บ และหายไปเมื่อจบ (สำเร็จ)', async () => {
    const storage = memoryStorage()
    let during = null
    const engine = fakeEngine({
      recognize: jest.fn(async () => {
        during = storage.getItem(CRASH_FLAG_KEY)
        return { text: RECEIPT_TEXT, confidence: 90 }
      }),
    })
    const { checker } = makeChecker({
      loadEngine: jest.fn(async () => engine),
      guard: createCrashGuard({ storage }),
    })
    await checker.check('A')
    expect(during).not.toBeNull()
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })

  // ⚠️ แต่ละแถวเป็น factory ที่ถูกเรียก "ในเทสต์" — jest.fn ที่สร้างตอนโหลดไฟล์ถูก resetMocks ล้าง impl ก่อนทุกเทสต์
  //    (เดิมสร้างในตารางตรงๆ ทำให้ทั้งสี่แถวไม่เคยจำลองสถานการณ์จริง — mutation test จับได้)
  test.each([
    ['อ่านเกินเวลา', () => ({ loadEngine: jest.fn(async () => fakeEngine({ recognize: () => new Promise(() => {}) })), recognizeTimeoutMs: 20 }), { status: CHECK.SKIPPED, reason: 'timeout' }],
    ['อ่านแล้ว error', () => ({ loadEngine: jest.fn(async () => fakeEngine({ recognize: async () => { throw new Error('x') } })) }), { status: CHECK.SKIPPED, reason: 'error', error: 'x' }],
    ['โหลดล้มเหลว', () => ({ loadEngine: jest.fn(async () => { throw new Error('x') }) }), { status: CHECK.LOAD_FAILED, reason: 'load', error: 'x' }],
    ['โหลดเกินเวลา', () => ({ loadEngine: jest.fn(() => new Promise(() => {})), loadTimeoutMs: 20 }), { status: CHECK.LOAD_FAILED, reason: 'load', error: 'timeout' }],
  ])('ร่องรอยถูกล้างเมื่อจบแบบ "%s" (แท็บไม่ได้ล่ม ครั้งหน้าไม่ควรโดนปล่อยผ่านฟรี)', async (name, makeOver, expected) => {
    const { checker, storage } = makeChecker(makeOver())
    expect(await checker.check('A')).toMatchObject(expected) // ยืนยันว่าจำลองสถานการณ์ได้จริง (ไม่ใช่ผ่านเพราะ error อื่น)
    await tick(5)
    expect(storage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })

  test('ร่องรอยเก่าเกินกำหนด → ไม่ถือว่าล่ม ตรวจปกติ', async () => {
    const { checker, storage } = makeChecker()
    storage.setItem(CRASH_FLAG_KEY, String(Date.now() - CRASH_FLAG_MAX_AGE_MS - 60_000))
    expect((await checker.check('A')).status).toBe(CHECK.OK)
  })
})

// ── เวลาตั้งต้น (ไม่ฉีดค่า) ────────────────────────────────────────────────────────────
// อ่านตัวหนังสือไม่เกิน 30 วินาที = ตามที่ตกลงกับผู้ใช้; เตรียมรูป 15 วิ / โหลดตัวอ่าน 45 วิ = ค่าที่ผมเลือกเอง (ปรับได้หลังวัดบนมือถือจริง
// — ต้องแก้เทสต์นี้พร้อมกัน เพื่อให้การเปลี่ยนเวลาเป็นการตัดสินใจที่ตั้งใจ ไม่ใช่เผลอแก้)

describe('เวลาตั้งต้นของแต่ละขั้น', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })
  // ไล่ microtask (setTimeout ใช้ไม่ได้ตอนนาฬิกาปลอม)
  const flush = async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve()
  }
  const hang = () => new Promise(() => {})

  test.each([
    ['เตรียมรูป', () => ({ prepare: jest.fn(hang) }), 15_000, { status: CHECK.SKIPPED, reason: 'timeout' }],
    ['โหลดตัวอ่าน', () => ({ loadEngine: jest.fn(hang) }), 45_000, { status: CHECK.LOAD_FAILED, reason: 'load', error: 'timeout' }],
    ['อ่านตัวหนังสือ', () => ({ loadEngine: jest.fn(async () => fakeEngine({ recognize: hang })) }), 30_000, { status: CHECK.SKIPPED, reason: 'timeout' }],
  ])('%s ค้าง → ตัดที่ %i มิลลิวินาทีพอดี (ไม่ก่อน ไม่หลัง)', async (name, makeOver, limit, expected) => {
    const { checker } = makeChecker(makeOver())
    let result
    checker.check('A').then((r) => {
      result = r
    })
    await flush()
    jest.advanceTimersByTime(limit - 1)
    await flush()
    expect(result).toBeUndefined() // ยังไม่ครบเวลา = ยังรออยู่
    jest.advanceTimersByTime(1)
    await flush()
    expect(result).toMatchObject(expected)
  })

  test('ตรวจสำเร็จแล้วไม่เหลือ timer ค้างเลย (กัน timer ตัดเวลา 15/45/30 วินาทีค้างทุกครั้งที่แลก)', async () => {
    const { checker } = makeChecker()
    const pending = checker.check('A')
    await flush()
    expect((await pending).status).toBe(CHECK.OK)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('ตรวจไม่สำเร็จ (อ่านเกินเวลา) แล้วก็ไม่เหลือ timer ค้าง', async () => {
    const { checker } = makeChecker({ loadEngine: jest.fn(async () => fakeEngine({ recognize: hang })) })
    let result
    checker.check('A').then((r) => {
      result = r
    })
    await flush()
    jest.advanceTimersByTime(30_000)
    await flush()
    expect(result).toMatchObject({ status: CHECK.SKIPPED, reason: 'timeout' })
    expect(jest.getTimerCount()).toBe(0)
  })
})

// ── ตัวตรวจจริงของแอป (singleton) ───────────────────────────────────────────────────────

describe('ตัวตรวจจริงของแอป', () => {
  test('หน้าปิด (pagehide) → ล้างร่องรอย: ปิดแท็บตามปกติกลางทางไม่ควรทำให้ครั้งหน้าโดนปล่อยผ่านฟรี', () => {
    jest.isolateModules(() => {
      // สร้างตัวตรวจจริงของแอป + ผูก pagehide (jsdom ไม่มี Worker → ไม่โหลดอะไร)
      require('./receiptOcr').preloadReceiptChecker()
    })
    window.localStorage.setItem(CRASH_FLAG_KEY, String(Date.now()))
    window.dispatchEvent(new Event('pagehide'))
    expect(window.localStorage.getItem(CRASH_FLAG_KEY)).toBeNull()
  })
})

// ── ค่าตั้งต้น ────────────────────────────────────────────────────────────────────

describe('ค่าตั้งต้นของตัวห่อ', () => {
  test('ร่องรอย "ครั้งก่อนไม่จบ" มีอายุ 6 ชั่วโมง (เก่ากว่านี้ไม่ถือว่าล่ม)', () => {
    expect(CRASH_FLAG_MAX_AGE_MS).toBe(6 * 60 * 60 * 1000)
  })

  test('ไฟล์ OCR ชี้ไปที่เว็บเราเอง (ไม่ใช่ CDN) และใช้แกน SIMD ไฟล์เดียว + ภาษาไทยคู่อังกฤษ', () => {
    // ไม่มี CDN เด็ดขาด — ทุกพาธขึ้นต้นด้วย /static/ocr/<โฟลเดอร์เวอร์ชัน> บนโดเมนเราเอง
    for (const p of [OCR_ASSETS.workerPath, OCR_ASSETS.corePath, OCR_ASSETS.langPath]) {
      expect(p).toMatch(/^\/static\/ocr\/tesseract-[\d.]+(\/|$)/)
      expect(p).not.toMatch(/^https?:/)
    }
    // worker กับ core เป็น "ไฟล์"; langPath เป็น "โฟลเดอร์" ไม่มี / ปิดท้าย (tesseract.js ต่อ /<lang>.traineddata.gz ให้เอง)
    expect(OCR_ASSETS.workerPath).toMatch(/^\/static\/ocr\/tesseract-[\d.]+\/worker\.min\.js$/)
    expect(OCR_ASSETS.corePath).toMatch(/^\/static\/ocr\/tesseract-[\d.]+\/tesseract-core-simd-lstm\.wasm\.js$/)
    expect(OCR_ASSETS.langPath).toMatch(/^\/static\/ocr\/tesseract-[\d.]+$/)
    expect(OCR_ASSETS.langPath).toBe(OCR_ASSETS.workerPath.replace(/\/worker\.min\.js$/, ''))
    expect([...OCR_ASSETS.langs]).toEqual(['tha', 'eng'])
  })

  test('ฟังก์ชันที่หน้าจอใช้ import ได้โดยไม่แตะเบราว์เซอร์ (สร้างตัวตรวจตอนเรียกครั้งแรกเท่านั้น)', () => {
    expect(typeof checkFoodReceipt).toBe('function')
    expect(typeof preloadReceiptChecker).toBe('function')
    expect(typeof releaseReceiptChecker).toBe('function')
  })
})
