// ชดเชยความคลาดเคลื่อนระหว่างนาฬิกาเครื่องกับเวลาเซิร์ฟเวอร์ (ไม่ใช้ Firestore จึงไม่กินโควตาอ่าน/เขียน)
// หลักการ: ยิง HEAD / ไปที่โฮสต์ของเว็บเอง (Firebase Hosting ส่ง HTTP Date header จากเวลาเซิร์ฟเวอร์จริงของ Google)
// ค่า Date มีความละเอียด 1 วินาที (ปัดเศษลง) จึงประมาณจุดกึ่งกลาง (+500 ms) + ครึ่งหนึ่งของ RTT → คลาดเคลื่อนราว ±0.5 วินาที
// ถ้าออฟไลน์ / อ่าน header ไม่ได้ / RTT ช้าผิดปกติ → คงค่า offset เดิมไว้ (เริ่มต้น = 0 = ใช้นาฬิกาเครื่องเหมือนเดิม)

const MAX_ACCEPTABLE_RTT_MS = 5000
const MIN_RESYNC_INTERVAL_MS = 5 * 60 * 1000
const CLOCK_JUMP_THRESHOLD_MS = 2000

let offsetMs = 0
let lastSyncedWallMs = 0
let lastWallSampleMs = 0
let lastMonoSampleMs = null
let inFlight = null
let generation = 0
const listeners = new Set()

const readMono = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : null)

export function getServerOffsetMs() {
  return offsetMs
}

export function getServerNowMs(deviceNowMs = Date.now()) {
  return deviceNowMs + offsetMs
}

export function subscribeServerOffset(fn) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function setOffset(nextOffset) {
  if (!Number.isFinite(nextOffset)) return
  const changed = nextOffset !== offsetMs
  offsetMs = nextOffset
  if (changed) {
    listeners.forEach((fn) => {
      try { fn(offsetMs) } catch { /* ignore listener error */ }
    })
  }
}

const isUnmockedJsdomFetch = (fn) =>
  typeof navigator !== 'undefined' &&
  /jsdom/i.test(navigator.userAgent || '') &&
  fn === globalThis.fetch &&
  !fn?._isMockFunction

// ฟังก์ชันล้วนสำหรับวัด offset (serverNow - deviceNow) จาก HEAD request 1 ครั้ง; คืน null ถ้าวัดไม่ได้หรือไม่น่าเชื่อถือ
export async function fetchServerOffset({ fetchFn, url = '/', nowFn = Date.now, monoFn = readMono } = {}) {
  const activeFetch = fetchFn === undefined ? globalThis.fetch : fetchFn
  if (typeof activeFetch !== 'function') return null
  if (fetchFn === undefined && isUnmockedJsdomFetch(activeFetch)) return null
  const startMono = monoFn()
  const startWall = nowFn()
  try {
    const res = await activeFetch(url, { method: 'HEAD', cache: 'no-store' })
    const endMono = monoFn()
    const endWall = nowFn()
    const dateHeader = res?.headers?.get?.('date')
    if (!dateHeader) return null
    const serverHeaderMs = Date.parse(dateHeader)
    if (!Number.isFinite(serverHeaderMs)) return null
    const rtt = startMono != null && endMono != null ? Math.max(0, endMono - startMono) : Math.max(0, endWall - startWall)
    if (rtt > MAX_ACCEPTABLE_RTT_MS) return null
    // HTTP Date ปัดลงระดับวินาที [header, header + 1000) → ใช้จุดกึ่งกลาง +500 ms + ครึ่ง RTT
    const estimatedServerAtEnd = serverHeaderMs + 500 + rtt / 2
    return Math.round(estimatedServerAtEnd - endWall)
  } catch {
    return null
  }
}

// ตรวจว่านาฬิกาเครื่องกระโดดเทียบกับนาฬิกา monotonic หรือไม่ (เช่น พนักงานปรับเวลาเครื่องหรือเครื่องตื่นจากหลับ)
function hasClockJumped(nowMs, monoMs) {
  if (!lastWallSampleMs || lastMonoSampleMs == null || monoMs == null) return false
  const wallDelta = nowMs - lastWallSampleMs
  const monoDelta = monoMs - lastMonoSampleMs
  return Math.abs(wallDelta - monoDelta) > CLOCK_JUMP_THRESHOLD_MS
}

// ซิงก์ offset กับเซิร์ฟเวอร์ (มี throttle 5 นาที และรวมคำขอที่ยิงซ้อนพร้อมกัน; ส่ง force: true เมื่อต้องการวัดใหม่ทันที)
export function syncServerClock({ force = false, fetchFn, url } = {}) {
  const now = Date.now()
  const mono = readMono()
  const jumped = hasClockJumped(now, mono)
  lastWallSampleMs = now
  lastMonoSampleMs = mono

  if (!force && !jumped && lastSyncedWallMs > 0 && now - lastSyncedWallMs < MIN_RESYNC_INTERVAL_MS) {
    return Promise.resolve(offsetMs)
  }
  if (!force && inFlight) return inFlight

  generation += 1
  const myGen = generation
  const promise = fetchServerOffset({ fetchFn, url })
    .then((measured) => {
      if (myGen === generation && measured != null) {
        lastSyncedWallMs = Date.now()
        lastWallSampleMs = lastSyncedWallMs
        lastMonoSampleMs = readMono()
        setOffset(measured)
      }
      return offsetMs
    })
    .finally(() => {
      if (inFlight === promise) inFlight = null
    })

  inFlight = promise
  return promise
}

// สำหรับเทสต์เท่านั้น: รีเซ็ตสถานะนาฬิกากลับค่าเริ่มต้น
export function resetServerClock(initialOffset = 0) {
  generation += 1
  offsetMs = initialOffset
  lastSyncedWallMs = 0
  lastWallSampleMs = 0
  lastMonoSampleMs = null
  inFlight = null
}
