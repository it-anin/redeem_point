import { fitWithin, prepareImage, ImageDecodeError, MAX_PIXELS, MAX_SIDE } from './receiptImage'

// ── fitWithin: ขนาดที่ส่งให้ OCR ─────────────────────────────────────────────────────

describe('fitWithin', () => {
  test.each([
    // [กว้าง, สูง, กว้างใหม่, สูงใหม่, หมายเหตุ]
    [800, 600, 800, 600, 'รูปเล็กไม่ถูกขยาย'],
    [1080, 2400, 1080, 2400, 'แคปจอมือถือ (2.6 ล้านพิกเซล) ไม่ถูกย่อ — ตัวหนังสือคมเท่าต้นฉบับ'],
    [2000, 1500, 2000, 1500, 'พอดีงบ 3 ล้านพิกเซล = ไม่ย่อ'],
    [4000, 3000, 2000, 1500, 'ภาพถ่าย 12 ล้านพิกเซล → ย่อครึ่ง'],
    [3000, 4000, 1500, 2000, 'แนวตั้ง'],
    [10000, 50, 4096, 20, 'แถบบางยาวมาก → ติดเพดานด้านยาว'],
    [1, 8000, 1, 4096, 'ด้านแคบ (กว้าง) ไม่ต่ำกว่า 1px'],
    [8000, 1, 4096, 1, 'ด้านแคบ (สูง) ไม่ต่ำกว่า 1px'],
    [1, 1, 1, 1, 'เล็กสุด'],
  ])('%s×%s → %s×%s (%s)', (w, h, nw, nh) => {
    const r = fitWithin(w, h)
    expect([r.width, r.height]).toEqual([nw, nh])
  })

  test('แคปจอใบเสร็จยาวๆ (1080×6000): ย่อตามจำนวนพิกเซลรวม ไม่ใช่ตามด้านยาว — ตัวหนังสือไม่เล็กกว่า ~68% ของต้นฉบับ', () => {
    const r = fitWithin(1080, 6000)
    expect(r.width * r.height).toBeLessThanOrEqual(MAX_PIXELS)
    expect(r.scale).toBeGreaterThan(0.68)
    expect(r.width).toBeGreaterThan(730) // ถ้าจำกัดด้านยาวเหลือ 2000 กว้างจะเหลือแค่ 360 → อ่านไม่ออก
  })

  test('ค่าจำกัดปรับได้', () => {
    expect(fitWithin(1000, 1000, { maxPixels: 250000 })).toMatchObject({ width: 500, height: 500 })
    expect(fitWithin(1000, 500, { maxSide: 400 })).toMatchObject({ width: 400, height: 200 })
  })

  test.each([[0, 100], [100, 0], [-1, 5], [NaN, 5], [Infinity, 5], ['abc', 5], [undefined, 5], [0.5, 5]])(
    'ขนาดที่ใช้ไม่ได้ (%s×%s) → ImageDecodeError',
    (w, h) => {
      expect(() => fitWithin(w, h)).toThrow(ImageDecodeError)
    },
  )

  test('สุ่ม 2,000 ขนาด: ไม่ขยาย · ไม่เกินงบพิกเซล · ไม่เกินด้านยาวสูงสุด · ไม่ต่ำกว่า 1px · สัดส่วนคงเดิม', () => {
    let seed = 99
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    // เก็บ "ขนาดที่ฝ่าฝืน" ไว้แล้ว expect ทีเดียวตอนท้าย (กฎ lint ห้าม expect ใต้ if; พังแล้วเห็นเลยว่าขนาดไหน)
    const violations = []
    for (let i = 0; i < 2000; i += 1) {
      const w = 1 + Math.floor(rnd() * 12000)
      const h = 1 + Math.floor(rnd() * 12000)
      const r = fitWithin(w, h)
      const shortSide = Math.min(r.width, r.height)
      const ratio = w / h
      // สัดส่วนคลาดได้ไม่เกินการปัดเศษ 1px ต่อด้าน (วัดเฉพาะเมื่อด้านสั้นพอให้วัดได้)
      const ratioError = shortSide >= 10 ? Math.abs(r.width / r.height - ratio) / ratio : 0
      const checks = {
        notUpscaled: r.width <= w && r.height <= h,
        withinPixelBudget: r.width * r.height <= MAX_PIXELS,
        withinMaxSide: Math.max(r.width, r.height) <= MAX_SIDE,
        atLeastOnePx: r.width >= 1 && r.height >= 1,
        ratioKept: ratioError < 2 / Math.max(shortSide, 1),
      }
      const failed = Object.keys(checks).filter((k) => !checks[k])
      if (failed.length) violations.push({ w, h, got: [r.width, r.height], failed })
    }
    expect(violations).toEqual([])
  })
})

// ── prepareImage: ลำดับการวาด/คืนทรัพยากร (canvas ปลอม) ─────────────────────────────

function makeEnv(over = {}) {
  const calls = []
  const ctx = {
    fillStyle: null,
    fillRect: (...a) => calls.push(['fillRect', ...a]),
    drawImage: (...a) => calls.push(['drawImage', ...a]),
  }
  const canvas = { width: 0, height: 0, getContext: () => ctx }
  const release = jest.fn()
  return {
    calls,
    ctx,
    canvas,
    release,
    decode: jest.fn(async () => ({ image: 'IMG', width: 4000, height: 3000, release })),
    createCanvas: jest.fn((w, h) => {
      canvas.width = w
      canvas.height = h
      return canvas
    }),
    toBlob: jest.fn(async () => 'BLOB'),
    releaseCanvas: jest.fn(),
    ...over,
  }
}

describe('prepareImage', () => {
  test('ย่อรูปตามงบ แล้วรองพื้นขาวก่อนวาด (รูปโปร่งใสไม่กลายเป็นพื้นดำ) ส่งคืน blob + ขนาดทั้งสองด้าน', async () => {
    const env = makeEnv()
    const r = await prepareImage('FILE', env)
    expect(env.decode).toHaveBeenCalledWith('FILE')
    expect(env.createCanvas).toHaveBeenCalledWith(2000, 1500)
    expect(env.ctx.fillStyle).toBe('#ffffff')
    expect(env.calls).toEqual([
      ['fillRect', 0, 0, 2000, 1500],
      ['drawImage', 'IMG', 0, 0, 2000, 1500],
    ])
    expect(env.toBlob).toHaveBeenCalledWith(env.canvas)
    expect(r).toEqual({ blob: 'BLOB', width: 2000, height: 1500, sourceWidth: 4000, sourceHeight: 3000 })
  })

  test('คืนทรัพยากร (รูปต้นทาง + canvas) ทุกครั้งที่สำเร็จ', async () => {
    const env = makeEnv()
    await prepareImage('FILE', env)
    expect(env.release).toHaveBeenCalledTimes(1)
    expect(env.releaseCanvas).toHaveBeenCalledWith(env.canvas)
  })

  test('รูปเล็กไม่ถูกขยาย', async () => {
    const env = makeEnv({ decode: jest.fn(async () => ({ image: 'IMG', width: 300, height: 200 })) })
    const r = await prepareImage('FILE', env)
    expect([r.width, r.height]).toEqual([300, 200])
  })

  test('ถอดรหัสไม่ได้ → ImageDecodeError (เก็บสาเหตุไว้) และไม่สร้าง canvas', async () => {
    const cause = new Error('bad image')
    const env = makeEnv({ decode: jest.fn(async () => { throw cause }) })
    const err = await prepareImage('FILE', env).catch((e) => e)
    expect(err).toBeInstanceOf(ImageDecodeError)
    expect(err.cause).toBe(cause)
    expect(env.createCanvas).not.toHaveBeenCalled()
  })

  test('ถอดรหัสได้แต่ขนาดใช้ไม่ได้ (0×0) → ImageDecodeError และคืนรูปต้นทาง (ไม่สร้าง canvas)', async () => {
    const release = jest.fn()
    const env = makeEnv({ decode: jest.fn(async () => ({ image: 'IMG', width: 0, height: 0, release })) })
    await expect(prepareImage('FILE', env)).rejects.toBeInstanceOf(ImageDecodeError)
    expect(release).toHaveBeenCalledTimes(1) // บิตแมปที่ถอดรหัสแล้วกินหน่วยความจำหลายสิบ MB ต้องไม่รั่วแม้ขนาดใช้ไม่ได้
    expect(env.createCanvas).not.toHaveBeenCalled()
    expect(env.releaseCanvas).not.toHaveBeenCalled()
  })

  test('แปลงเป็น blob ไม่สำเร็จ → โยน error ธรรมดา (ไม่ใช่ ImageDecodeError = ไม่ใช่ความผิดของรูป) และยังคืนทรัพยากร', async () => {
    const env = makeEnv({ toBlob: jest.fn(async () => { throw new Error('toBlob failed') }) })
    const err = await prepareImage('FILE', env).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(ImageDecodeError)
    expect(env.release).toHaveBeenCalledTimes(1)
    expect(env.releaseCanvas).toHaveBeenCalledTimes(1)
  })

  test('canvas วาดไม่ได้ (getContext = null) → error ธรรมดา และยังคืนทรัพยากร', async () => {
    const env = makeEnv()
    env.canvas.getContext = () => null
    const err = await prepareImage('FILE', env).catch((e) => e)
    expect(err).not.toBeInstanceOf(ImageDecodeError)
    expect(env.release).toHaveBeenCalledTimes(1)
    expect(env.releaseCanvas).toHaveBeenCalledTimes(1)
  })

  test('คืนทรัพยากรพลาด (release โยน error) ไม่ทำให้ผลตรวจพัง', async () => {
    const env = makeEnv()
    env.release.mockImplementation(() => {
      throw new Error('close failed')
    })
    await expect(prepareImage('FILE', env)).resolves.toMatchObject({ blob: 'BLOB' })
  })
})
