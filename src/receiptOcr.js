// ตัวห่อ OCR ของ "ตรวจหลักฐานรางวัลค่าอาหาร"
//   รูป → ย่อรูป (receiptImage.js) → Tesseract.js (ไทย+อังกฤษ) ในมือถือของพนักงานเอง → analyzeReceiptText (foodReceipt.js) → ผลตรวจ
//
// จุดต่อเดียวที่หน้าจอใช้:  checkFoodReceipt(file, { minAmount, onPhase })  (+ preloadReceiptChecker / releaseReceiptChecker)
// อยากเปลี่ยนไปใช้ AI ฝั่งคลาวด์ในอนาคต → เปลี่ยนที่ไฟล์นี้ไฟล์เดียว (ดู docs/adr/0001)
//
// หลักการ: ตัวตรวจพังหรือรันไม่ได้ ต้องไม่ทำให้พนักงานแลกไม่ได้ — ทุกกรณีที่ "ตัวตรวจมีปัญหาเอง" ปล่อยผ่าน (ง.) ให้แอดมินดูรูปตอนอนุมัติ:
//   • เครื่องรันไม่ได้ (ไม่มี WebAssembly SIMD/Worker/canvas) → ไม่โหลดอะไรเลย
//   • อ่านเกิน 30 วินาที / อ่านแล้วเกิดข้อผิดพลาดที่ไม่คาดคิด
//   • โหลดไฟล์ตัวตรวจไม่สำเร็จ 2 ครั้งติดกัน (ครั้งแรกให้ "ตรวจอีกครั้ง" เพราะอาจแค่สัญญาณหลุด)
//   • ครั้งก่อนหน้าค้าง/ล่มกลางทาง (หน่วยความจำไม่พอแล้วแท็บถูกฆ่า) → ครั้งถัดไปปล่อยผ่านหนึ่งครั้ง กันวนล่มซ้ำไม่จบ
// มีข้อยกเว้นเดียวที่ไม่ปล่อยผ่าน: ไฟล์ที่เบราว์เซอร์เปิดเป็นรูปไม่ได้ (NOT_DOC / reason 'undecodable') — แอดมินก็เปิดดูไม่ได้เหมือนกัน
//
// ผลลัพธ์ของ checkFoodReceipt:
//   • null = ถูกยกเลิก (มีรูปใหม่มาแทน / ปิดโมดัลแล้ว) → หน้าจอต้องทิ้งผลนี้
//   • ไม่ใช่ null = { status (CHECK.*), amount, minAmount, label, reason, ms, error? , text?, confidence? }
//     text/confidence (ข้อความดิบจาก OCR) มีเฉพาะเมื่ออ่านได้ — ใช้ในหน้าทดสอบของแอดมิน

import { analyzeReceiptText, CHECK } from './foodReceipt'
import { prepareImage, ImageDecodeError } from './receiptImage'

// โฟลเดอร์ต้องตรงกับ public/static/ocr/<ชื่อ> (มีเทสต์ตรวจ) — เปลี่ยนเวอร์ชันต้องเปลี่ยนชื่อโฟลเดอร์ (ไฟล์เสิร์ฟแบบ immutable 1 ปี)
export const OCR_ASSET_VERSION = 'tesseract-7.0.0'
const ASSET_BASE = `${process.env.PUBLIC_URL || ''}/static/ocr/${OCR_ASSET_VERSION}`
export const OCR_ASSETS = Object.freeze({
  workerPath: `${ASSET_BASE}/worker.min.js`,
  // ชี้ไฟล์ตรงๆ (ลงท้าย .js) = ไม่ให้ tesseract เลือกแกนเองจากโฟลเดอร์ — เรามีแกน SIMD แกนเดียว (ดู README ในโฟลเดอร์)
  corePath: `${ASSET_BASE}/tesseract-core-simd-lstm.wasm.js`,
  langPath: ASSET_BASE, // tesseract ต่อท้ายเป็น /<ภาษา>.traineddata.gz เอง
  langs: Object.freeze(['tha', 'eng']),
})

export const PHASE = Object.freeze({ LOADING: 'loading', READING: 'reading' })

export const PREPARE_TIMEOUT_MS = 15_000
export const LOAD_TIMEOUT_MS = 45_000
export const RECOGNIZE_TIMEOUT_MS = 30_000

export const CRASH_FLAG_KEY = 'receiptOcrRunning'
export const CRASH_FLAG_MAX_AGE_MS = 6 * 60 * 60 * 1000

// ── 1) เครื่องนี้รันตัวตรวจได้ไหม ───────────────────────────────────────────────────────

// ไบต์โมดูล WebAssembly ที่มีคำสั่ง SIMD หนึ่งคำสั่ง — WebAssembly.validate ได้ true เฉพาะเบราว์เซอร์ที่รองรับ SIMD
// (แกน OCR ที่เราฝังไว้เป็นแบบ SIMD; แกนธรรมดาช้ากว่า ~3.3 เท่า จึงไม่ฝังไว้ — เครื่องที่ไม่รองรับจะปล่อยผ่าน ไม่ใช่ใช้แกนช้า)
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

export function browserCapabilityEnv() {
  return {
    hasWebAssembly: typeof WebAssembly === 'object' && WebAssembly !== null && typeof WebAssembly.validate === 'function',
    validateWasm: (bytes) => WebAssembly.validate(bytes),
    hasWorker: typeof Worker === 'function',
    hasCanvas: typeof document !== 'undefined' && typeof document.createElement === 'function',
    hasImageDecode:
      typeof createImageBitmap === 'function' ||
      (typeof Image === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'),
  }
}

// → { ok: true } หรือ { ok: false, reason: 'noWasm' | 'noWorker' | 'noImage' | 'noSimd' }
export function checkCapability(env = browserCapabilityEnv()) {
  if (!env.hasWebAssembly) return { ok: false, reason: 'noWasm' }
  if (!env.hasWorker) return { ok: false, reason: 'noWorker' }
  if (!env.hasCanvas || !env.hasImageDecode) return { ok: false, reason: 'noImage' }
  let simd = false
  try {
    simd = !!env.validateWasm(SIMD_PROBE)
  } catch {
    simd = false
  }
  return simd ? { ok: true } : { ok: false, reason: 'noSimd' }
}

// ── 2) ร่องรอย "ครั้งก่อนค้าง/ล่ม" ─────────────────────────────────────────────────────
// ตอนโหลดตัวตรวจ/อ่านรูป เขียนเวลาลง localStorage ไว้ แล้วลบเมื่อจบ — ถ้าแท็บถูกระบบฆ่ากลางทาง (หน่วยความจำมือถือไม่พอ)
// ร่องรอยจะค้างอยู่ → ครั้งถัดไปที่เปิดมาเจอ = "ครั้งก่อนไม่จบ" → ปล่อยผ่านหนึ่งครั้ง (ไม่งั้นเครื่องที่ล่มทุกครั้งจะแลกไม่ได้ตลอดกาล)
// ปิดแท็บเองกลางทางก็ทิ้งร่องรอยได้เหมือนกัน (แย่สุดคือได้ปล่อยผ่านหนึ่งครั้ง แอดมินยังดูรูปตอนอนุมัติ) — pagehide ช่วยล้างกรณีปิดตามปกติ
export function createCrashGuard({ storage, now = Date.now, key = CRASH_FLAG_KEY, maxAgeMs = CRASH_FLAG_MAX_AGE_MS } = {}) {
  let active = 0 // งานของ "เราเอง" ที่กำลังทำอยู่ในหน้านี้ (ไม่ใช่ร่องรอยของครั้งก่อน)
  const read = () => {
    try {
      return storage ? storage.getItem(key) : null
    } catch {
      return null
    }
  }
  const write = (value) => {
    try {
      if (!storage) return
      if (value === null) storage.removeItem(key)
      else storage.setItem(key, value)
    } catch {
      /* โหมดส่วนตัว/พื้นที่เต็ม — ไม่มีร่องรอยก็แค่ไม่มีกันล่มซ้ำ ไม่กระทบการตรวจ */
    }
  }
  return {
    // เริ่มงานหนัก → คืนฟังก์ชันจบงาน (เรียกซ้ำได้ ไม่เกิดผลซ้ำ)
    begin() {
      active += 1
      if (active === 1) write(String(now()))
      let finished = false
      return () => {
        if (finished) return
        finished = true
        active = Math.max(0, active - 1)
        if (active === 0) write(null)
      }
    },
    // มีร่องรอยของครั้งก่อนที่ไม่เคยจบไหม — เก็บกวาดทิ้งทันที (ใช้ได้ครั้งเดียวต่อร่องรอย)
    consumeResidue() {
      if (active > 0) return false
      const raw = read()
      if (raw === null || raw === undefined) return false
      write(null)
      const startedAt = Number(raw)
      return Number.isFinite(startedAt) && now() - startedAt < maxAgeMs
    },
    // หน้ากำลังปิดตามปกติ (ไม่ใช่ล่ม) → ล้างร่องรอย
    clear() {
      write(null)
    },
  }
}

function safeLocalStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

// ── 3) ตัวอ่านจริง (Tesseract.js) ──────────────────────────────────────────────────────

// โหลดไลบรารีแบบ lazy (แยกก้อนจากบันเดิลหลัก — คนที่ไม่เคยแลกรางวัลค่าอาหารไม่ต้องโหลด) และไฟล์ทั้งหมดมาจากเว็บเราเอง ไม่ใช่ CDN
export async function createTesseractEngine(assets = OCR_ASSETS) {
  const mod = await import('tesseract.js')
  const createWorker = mod.createWorker || (mod.default && mod.default.createWorker)
  // tesseract.js ไม่ reject promise ของ createWorker เมื่อ "โหลดไฟล์ภาษา/เริ่มระบบ" ไม่สำเร็จ (เช่นสัญญาณมือถือหลุดกลางทางตอนโหลดไฟล์ภาษา):
  // promise ค้างตลอดไปแล้วโยน error ออกนอก promise แทน (ลองใน Chromium จริงแล้ว: ต้องรอเพดานเวลา 45 วินาทีต่อครั้ง ก่อนจะรู้ว่าล้ม)
  // → รับ error ผ่าน errorHandler แล้วให้ล้มเหลวทันที · (ตัวอ่านที่โหลดไม่เสร็จนั้นไม่มีตัวจับให้ terminate — ค้างในหน่วยความจำจนปิดแท็บ
  //    ยอมรับได้: เกิดเฉพาะตอนโหลดล้ม และผู้ใช้ล้มซ้ำสองครั้งก็ถูกปล่อยผ่านแล้ว)
  // (ถ้าสร้างสำเร็จแล้ว errorHandler ยังทำงานต่อ: error ภายหลังของตัวอ่านจะไม่ถูกโยนเป็น uncaught error อีก — recognize ที่ล้มก็ reject ของมันเองอยู่แล้ว)
  let failEarly
  const loadFailed = new Promise((_, reject) => { failEarly = reject })
  const worker = await Promise.race([
    createWorker([...assets.langs], 1 /* OEM.LSTM_ONLY */, {
      workerPath: assets.workerPath,
      corePath: assets.corePath,
      langPath: assets.langPath,
      // ไม่ใช้แคช IndexedDB ของ tesseract: ไฟล์ทั้งหมดเป็น immutable อยู่ในแคช HTTP ของเบราว์เซอร์อยู่แล้ว และ IndexedDB เป็นจุดที่ล้มได้ (โหมดส่วนตัว/โควตา)
      cacheMethod: 'none',
      errorHandler: (err) => failEarly(err instanceof Error ? err : new Error(String(err))),
    }),
    loadFailed,
  ])
  return {
    async recognize(blob) {
      const { data } = await worker.recognize(blob)
      return { text: data.text, confidence: data.confidence }
    },
    async terminate() {
      await worker.terminate()
    },
  }
}

// ── 4) ตัวตรวจ (ตรรกะสถานะ/เวลา/ยกเลิก — ฉีดส่วนที่แตะเบราว์เซอร์ได้ทั้งหมดเพื่อเทสต์) ───────────────

const CANCELLED = Symbol('cancelled')

class CheckTimeoutError extends Error {
  constructor() {
    super('timeout')
    this.name = 'CheckTimeoutError'
  }
}

// รอ promise แต่ไม่เกิน ms และเลิกรอทันทีที่ถูกยกเลิก (ได้ CANCELLED) — ล้าง timer เสมอ ไม่ทิ้ง timer ค้าง
function raceWithTimeout(promise, ms, cancelled) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new CheckTimeoutError()), ms)
  })
  return Promise.race([promise, timeout, cancelled]).finally(() => clearTimeout(timer))
}

const errorText = (err) => String((err && err.message) || err || '')

export function createReceiptChecker(deps = {}) {
  const {
    loadEngine = () => createTesseractEngine(),
    prepare = prepareImage,
    capability = checkCapability,
    analyze = analyzeReceiptText,
    now = Date.now,
    guard = createCrashGuard({ storage: safeLocalStorage(), now }),
    prepareTimeoutMs = PREPARE_TIMEOUT_MS,
    loadTimeoutMs = LOAD_TIMEOUT_MS,
    recognizeTimeoutMs = RECOGNIZE_TIMEOUT_MS,
  } = deps

  let slot = null //       ตัวอ่านที่กำลังโหลด/โหลดเสร็จแล้ว: { promise, ready, done }
  let current = null //    งานตรวจที่กำลังทำ: { phase, cancelled, cancel }
  let loadFailures = 0 //  โหลดล้มเหลวติดกันกี่ครั้ง (สำเร็จเมื่อไรเริ่มนับใหม่)
  let skipNext = false //  เจอร่องรอย "ครั้งก่อนไม่จบ" → การตรวจครั้งถัดไปปล่อยผ่าน

  const skipped = (reason, err) => ({
    status: CHECK.SKIPPED,
    amount: null,
    label: null,
    reason,
    ...(err ? { error: errorText(err) } : {}),
  })

  function acquireSlot() {
    if (slot) return slot
    const done = guard.begin()
    const s = { promise: null, ready: false, done }
    s.promise = Promise.resolve()
      .then(() => loadEngine())
      .then(
        (engine) => {
          s.ready = true
          done()
          return engine
        },
        (err) => {
          done()
          if (slot === s) slot = null // ให้ครั้งต่อไปลองโหลดใหม่
          throw err
        },
      )
    s.promise.catch(() => {}) // preload ที่ล้มเหลวโดยไม่มีใครรออยู่ ต้องไม่ขึ้น unhandled rejection
    slot = s
    return s
  }

  // ทิ้งตัวอ่านปัจจุบัน (ค้าง/เกินเวลา/ปิดโมดัล) — ถ้ายังโหลดไม่เสร็จ จะถูก terminate ทันทีที่โหลดเสร็จ ไม่รั่ว
  function dropEngine() {
    const s = slot
    slot = null
    if (!s) return
    s.done()
    s.promise
      .then((engine) => engine.terminate())
      .catch(() => {})
  }

  function consumeCrashResidue() {
    if (skipNext) return true
    if (guard.consumeResidue()) skipNext = true
    return skipNext
  }

  // เริ่มโหลดตัวตรวจล่วงหน้า (ตอนเปิดกล่องยืนยันแลก) เพื่อให้ตอนเลือกรูปพร้อมใช้ — ไม่คืนผล ไม่นับเป็นการโหลดล้มเหลว
  function preload() {
    if (!capability().ok) return
    if (consumeCrashResidue()) return
    acquireSlot()
  }

  // ปิดกล่องยืนยัน/ออกจากหน้า → ยกเลิกงานที่ค้าง แล้วคืนหน่วยความจำ (ตัวอ่านกิน RAM ร้อยกว่า MB)
  function release() {
    if (current) current.cancel()
    dropEngine()
  }

  async function check(file, { minAmount, onPhase } = {}) {
    const startedAt = now()
    const notify = (phase) => {
      try {
        if (onPhase) onPhase(phase)
      } catch {
        /* callback ของหน้าจอพังต้องไม่ทำให้การตรวจพัง */
      }
    }
    const finish = (result) => ({ minAmount, ...result, ms: now() - startedAt })

    // รูปใหม่มาแทนรูปเดิม → ยกเลิกงานเดิม; ถ้าเดิมกำลังอ่านอยู่ ตัวอ่านกำลังยุ่ง → ทิ้งแล้วโหลดใหม่ดีกว่ารอให้อ่านรูปที่ไม่ใช้แล้วจบ
    if (current) {
      const previous = current
      previous.cancel()
      if (previous.phase === 'reading') dropEngine()
    }
    const run = { phase: 'start', cancelled: false, cancel: null }
    const cancelled = new Promise((resolve) => {
      run.cancel = () => {
        run.cancelled = true
        resolve(CANCELLED)
      }
    })
    current = run

    try {
      const cap = capability()
      if (!cap.ok) return finish(skipped(cap.reason))
      if (consumeCrashResidue()) {
        skipNext = false
        return finish(skipped('previousCrash'))
      }

      // 1) เปิดรูป + ย่อ (ทำก่อนโหลดตัวอ่าน: ไฟล์ที่เปิดไม่ได้จะรู้ทันที ไม่ต้องรอโหลด)
      run.phase = 'preparing'
      let image
      try {
        image = await raceWithTimeout(Promise.resolve().then(() => prepare(file)), prepareTimeoutMs, cancelled)
      } catch (err) {
        if (err instanceof ImageDecodeError) {
          return finish({ status: CHECK.NOT_DOC, amount: null, label: null, reason: 'undecodable' })
        }
        return finish(skipped(err instanceof CheckTimeoutError ? 'timeout' : 'error', err))
      }
      if (image === CANCELLED || run.cancelled) return null

      // 2) โหลดตัวอ่าน (ส่วนใหญ่โหลดไว้แล้วตอนเปิดกล่องยืนยัน)
      run.phase = 'loading'
      const s = acquireSlot()
      if (!s.ready) notify(PHASE.LOADING)
      let engine
      try {
        engine = await raceWithTimeout(s.promise, loadTimeoutMs, cancelled)
      } catch (err) {
        dropEngine()
        loadFailures += 1
        if (loadFailures >= 2) return finish(skipped('loadFailed', err)) // ล้มซ้ำ = ปัญหาฝั่งเรา/เครือข่ายนี้ อย่าให้บล็อกคน
        return finish({ status: CHECK.LOAD_FAILED, amount: null, label: null, reason: 'load', error: errorText(err) })
      }
      if (engine === CANCELLED || run.cancelled) return null
      loadFailures = 0

      // 3) อ่านตัวหนังสือ
      run.phase = 'reading'
      notify(PHASE.READING)
      const endRun = guard.begin()
      let ocr
      try {
        ocr = await raceWithTimeout(Promise.resolve().then(() => engine.recognize(image.blob)), recognizeTimeoutMs, cancelled)
      } catch (err) {
        dropEngine() // อาจค้าง/พัง → ทิ้ง ครั้งหน้าโหลดใหม่
        return finish(skipped(err instanceof CheckTimeoutError ? 'timeout' : 'error', err))
      } finally {
        endRun()
      }
      if (ocr === CANCELLED || run.cancelled) return null

      const analysis = analyze(ocr.text, { minAmount, confidence: ocr.confidence })
      return finish({ ...analysis, text: ocr.text, confidence: ocr.confidence })
    } catch (err) {
      // บั๊กของตัวตรวจเอง (ไม่ใช่เหตุที่คาดไว้ข้างบน) → ปล่อยผ่าน ไม่บล็อกพนักงาน
      return finish(skipped('error', err))
    } finally {
      if (current === run) current = null
    }
  }

  return { check, preload, release }
}

// ── 5) ตัวตรวจที่แอปใช้จริง (สร้างตอนเรียกครั้งแรก — ไม่แตะเบราว์เซอร์ตอน import) ────────────────

let defaultChecker = null

function getDefaultChecker() {
  if (!defaultChecker) {
    const guard = createCrashGuard({ storage: safeLocalStorage() })
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pagehide', () => guard.clear())
    }
    defaultChecker = createReceiptChecker({ guard })
  }
  return defaultChecker
}

export const checkFoodReceipt = (file, options) => getDefaultChecker().check(file, options)
export const preloadReceiptChecker = () => getDefaultChecker().preload()
export const releaseReceiptChecker = () => getDefaultChecker().release()
