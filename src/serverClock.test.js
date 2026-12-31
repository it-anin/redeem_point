import {
  fetchServerOffset,
  getServerNowMs,
  getServerOffsetMs,
  resetServerClock,
  subscribeServerOffset,
  syncServerClock,
} from './serverClock'

const mkRes = (dateStr) => ({
  headers: { get: (k) => (k.toLowerCase() === 'date' ? dateStr : null) },
})

beforeEach(() => {
  resetServerClock()
})

afterEach(() => {
  jest.useRealTimers()
  resetServerClock()
})

describe('fetchServerOffset — คำนวณส่วนต่างเวลาเซิร์ฟเวอร์จาก HTTP Date header', () => {
  test('นาฬิกาเครื่องเร็วกว่าเซิร์ฟเวอร์ 5 วิ (RTT 100 ms): คืน offset ติดลบโดยประมาณกึ่งกลาง +500 ms + RTT/2', async () => {
    const serverHeaderMs = Date.UTC(2026, 9, 12, 7, 59, 50) // 14:59:50 เวลาไทย (ช่วงจริง .000..999 → กลาง .500)
    const serverDateStr = new Date(serverHeaderMs).toUTCString()
    let mono = 1000
    let wall = serverHeaderMs + 5000 // เครื่องเร็วกว่า 5000 ms
    const fetchFn = jest.fn(async () => {
      mono += 100 // RTT = 100 ms
      wall += 100
      return mkRes(serverDateStr)
    })

    const offset = await fetchServerOffset({
      fetchFn,
      nowFn: () => wall,
      monoFn: () => mono,
    })

    // estimatedServerAtEnd = serverHeaderMs + 500 + 50 = serverHeaderMs + 550
    // endWall = serverHeaderMs + 5100 → offset = 550 - 5100 = -4550
    expect(offset).toBe(-4550)
    expect(fetchFn).toHaveBeenCalledWith('/', { method: 'HEAD', cache: 'no-store' })
  })

  test('นาฬิกาเครื่องช้ากว่าเซิร์ฟเวอร์ 12 วิ (RTT 40 ms): คืน offset บวก', async () => {
    const serverHeaderMs = Date.UTC(2026, 9, 12, 7, 59, 50)
    let mono = 500
    let wall = serverHeaderMs - 12000
    const fetchFn = async () => {
      mono += 40
      wall += 40
      return mkRes(new Date(serverHeaderMs).toUTCString())
    }

    const offset = await fetchServerOffset({
      fetchFn,
      nowFn: () => wall,
      monoFn: () => mono,
    })

    // estimatedServerAtEnd = serverHeaderMs + 520, endWall = serverHeaderMs - 11960 → +12480
    expect(offset).toBe(12480)
  })

  test('คืน null เมื่อไม่มี fetch, ไม่มี Date header, Date เพี้ยน, เน็ตหลุด หรือ RTT ช้าเกิน 5 วิ', async () => {
    expect(await fetchServerOffset({ fetchFn: undefined })).toBeNull()
    expect(await fetchServerOffset({ fetchFn: async () => mkRes(null) })).toBeNull()
    expect(await fetchServerOffset({ fetchFn: async () => mkRes('not-a-date') })).toBeNull()
    expect(await fetchServerOffset({ fetchFn: async () => { throw new Error('offline') } })).toBeNull()

    let mono = 0
    const slowFetch = async () => {
      mono += 6000
      return mkRes(new Date(Date.UTC(2026, 9, 12, 8, 0, 0)).toUTCString())
    }
    expect(await fetchServerOffset({ fetchFn: slowFetch, monoFn: () => mono })).toBeNull()
  })
})

describe('syncServerClock — cache, throttle, แจ้งเตือนผู้ฟัง และ reset', () => {
  test('ซิงก์แล้วอัปเดต getServerOffsetMs / getServerNowMs และแจ้ง subscriber; ไม่ยิงซ้ำภายใน 5 นาทีเว้นแต่ force: true', async () => {
    jest.useFakeTimers()
    const baseMs = Date.UTC(2026, 9, 12, 8, 0, 0)
    jest.setSystemTime(baseMs)

    const onOffset = jest.fn()
    const unsub = subscribeServerOffset(onOffset)

    // เซิร์ฟเวอร์ช้ากว่าเครื่อง 3 วิ → serverHeader = baseMs - 3000 → offset ≈ -2500
    const fetchFn = jest.fn(async () => mkRes(new Date(baseMs - 3000).toUTCString()))
    await syncServerClock({ fetchFn })

    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(getServerOffsetMs()).toBe(-2500)
    expect(getServerNowMs(baseMs)).toBe(baseMs - 2500)
    expect(onOffset).toHaveBeenCalledWith(-2500)

    // เรียกซ้ำภายใน 5 นาที → ใช้ค่าเดิม ไม่ยิงซ้ำ
    jest.advanceTimersByTime(60 * 1000)
    await syncServerClock({ fetchFn })
    expect(fetchFn).toHaveBeenCalledTimes(1)

    // force: true → ยิงใหม่ทันที
    await syncServerClock({ force: true, fetchFn })
    expect(fetchFn).toHaveBeenCalledTimes(2)

    unsub()
  })

  test('เรียกซ้อนพร้อมกันหลายจุด → ยิง HEAD ครั้งเดียว (dedupe)', async () => {
    let resolveFetch
    const fetchFn = jest.fn(() => new Promise((r) => { resolveFetch = r }))
    const p1 = syncServerClock({ fetchFn })
    const p2 = syncServerClock({ fetchFn })
    expect(fetchFn).toHaveBeenCalledTimes(1)

    resolveFetch(mkRes(new Date(Date.now()).toUTCString()))
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toBe(r2)
  })

  test('resetServerClock ล้าง offset และไม่ให้คำขอเก่าที่ค้างอยู่มาเขียนทับ', async () => {
    let resolveFetch
    const fetchFn = jest.fn(() => new Promise((r) => { resolveFetch = r }))
    const pending = syncServerClock({ fetchFn })

    resetServerClock(0)
    resolveFetch(mkRes(new Date(Date.now() - 10000).toUTCString()))
    await pending

    expect(getServerOffsetMs()).toBe(0)
  })
})
