import { summarizeSamples, samplesToTsv, EXPECT } from './receiptSamples'

// สเปกเขียนเป็นตัวเลข/ข้อความตายตัว (ไม่ดึงจากโค้ดจริงมาเทียบกันเอง)
const res = (status, extra = {}) => ({ status, amount: null, label: null, reason: null, minAmount: 200, ms: 2000, ...extra })
const row = (name, expected, result) => ({ name, expected, result })

describe('summarizeSamples', () => {
  test('ไม่มีรูป → ศูนย์ทั้งหมด และไม่มีสถิติเวลา', () => {
    expect(summarizeSamples([])).toEqual({
      checked: 0, unlabeled: 0, skipped: 0,
      shouldPass: { total: 0, blocked: 0 }, shouldFail: { total: 0, passed: 0 }, timing: null,
    })
  })

  test('ควรผ่านแต่ถูกบล็อก = นับทุกสถานะที่กดยืนยันไม่ได้ (ต่ำกว่าเกณฑ์/ไม่ใช่เอกสาร/อ่านไม่ได้/โหลดไม่สำเร็จ); ผ่านและปล่อยผ่านไม่นับ', () => {
    const rows = [
      row('a', EXPECT.PASS, res('ok', { amount: 250 })),
      row('b', EXPECT.PASS, res('low', { amount: 150 })),
      row('c', EXPECT.PASS, res('notDoc')),
      row('d', EXPECT.PASS, res('unreadable')),
      row('e', EXPECT.PASS, res('loadFailed')),
      row('f', EXPECT.PASS, res('skipped')),
    ]
    expect(summarizeSamples(rows).shouldPass).toEqual({ total: 6, blocked: 4 })
  })

  test('ไม่ควรผ่านแต่หลุดผ่าน = ผ่านจริง หรือถูกปล่อยผ่านเพราะตรวจไม่ได้; ที่ถูกบล็อกไม่นับ', () => {
    const rows = [
      row('a', EXPECT.FAIL, res('ok', { amount: 999 })), //  ใบเสร็จอื่นที่ยอดถึง (ด่านนี้ไม่ตรวจว่าเป็นอาหาร) → หลุด
      row('b', EXPECT.FAIL, res('skipped')), //              ตรวจไม่ได้ → ปล่อยผ่าน → หลุด
      row('c', EXPECT.FAIL, res('notDoc')),
      row('d', EXPECT.FAIL, res('low', { amount: 50 })),
      row('e', EXPECT.FAIL, res('unreadable')),
    ]
    expect(summarizeSamples(rows).shouldFail).toEqual({ total: 5, passed: 2 })
  })

  test('นับเฉพาะที่ตรวจเสร็จแล้ว; รูปที่ยังไม่มีผลไม่เข้าสถิติ; ที่ยังไม่ระบุควรผ่าน/ไม่ควรผ่านแยกนับ', () => {
    const rows = [
      row('a', EXPECT.PASS, res('ok', { amount: 250 })),
      row('b', EXPECT.FAIL, res('notDoc')),
      row('c', EXPECT.NONE, res('ok', { amount: 300 })),
      row('d', EXPECT.PASS, null), // ยังรอคิว
      row('e', EXPECT.FAIL, null), // กำลังตรวจ
    ]
    expect(summarizeSamples(rows)).toMatchObject({
      checked: 3, unlabeled: 1,
      shouldPass: { total: 1, blocked: 0 }, shouldFail: { total: 1, passed: 0 },
    })
  })

  test('นับรูปที่ "ปล่อยผ่านเพราะตรวจไม่ได้" แยกไว้ (ไม่ว่าจะระบุควรผ่านหรือไม่)', () => {
    const rows = [
      row('a', EXPECT.PASS, res('skipped')),
      row('b', EXPECT.NONE, res('skipped')),
      row('c', EXPECT.FAIL, res('skipped')),
      row('d', EXPECT.PASS, res('ok', { amount: 250 })),
    ]
    expect(summarizeSamples(rows).skipped).toBe(3)
  })

  test('เวลา: เฉลี่ยและช้าสุด (มิลลิวินาที) เฉพาะผลที่มีตัวเลขเวลา', () => {
    const rows = [
      row('a', '', res('ok', { amount: 200, ms: 1000 })),
      row('b', '', res('ok', { amount: 200, ms: 4000 })),
      row('c', '', res('ok', { amount: 200, ms: 2500 })),
      row('d', '', { status: 'skipped', amount: null }), // ไม่มี ms
      row('e', '', res('ok', { amount: 200, ms: undefined })),
      row('f', '', res('ok', { amount: 200, ms: NaN })),
    ]
    expect(summarizeSamples(rows).timing).toEqual({ avgMs: 2500, maxMs: 4000 })
  })

  test('เวลา 0 ms เป็นเวลาจริง (เช่นตรวจไม่ได้แล้วปล่อยผ่านทันที) — นับรวมในค่าเฉลี่ย ไม่ถูกมองเป็น "ไม่มีเวลา"', () => {
    expect(summarizeSamples([row('a', '', res('skipped', { ms: 0 }))]).timing).toEqual({ avgMs: 0, maxMs: 0 })
    expect(summarizeSamples([row('a', '', res('skipped', { ms: 0 })), row('b', '', res('ok', { amount: 200, ms: 3000 }))]).timing).toEqual({ avgMs: 1500, maxMs: 3000 })
  })

  test('ใช้ผลแบบเดียวกับที่พนักงานเจอจริง: ยอดเท่าเกณฑ์พอดีผ่าน, ต่ำกว่าสตางค์เดียวบล็อก (ตัดสินที่ตัวตรวจ ไม่ใช่ที่นี่)', () => {
    // ตัวสรุปไม่คำนวณยอดเอง — เชื่อ status จากตัวตรวจ (ok = ผ่าน, low = บล็อก)
    const rows = [row('a', EXPECT.PASS, res('ok', { amount: 200 })), row('b', EXPECT.PASS, res('low', { amount: 199.99 }))]
    expect(summarizeSamples(rows).shouldPass).toEqual({ total: 2, blocked: 1 })
  })
})

describe('EXPECT', () => {
  test('ค่าที่ใช้เก็บ "ผลที่ควรเป็น" (ผูกกับตัวเลือกในหน้าและคอลัมน์ expected ของตาราง) และแก้ระหว่างรันไม่ได้', () => {
    expect({ ...EXPECT }).toEqual({ NONE: '', PASS: 'pass', FAIL: 'fail' })
    expect(Object.isFrozen(EXPECT)).toBe(true)
  })
})

describe('samplesToTsv', () => {
  test('หัวตาราง + หนึ่งบรรทัดต่อรูปที่ตรวจเสร็จ (คั่นด้วยแท็บ); รูปที่ยังไม่มีผลไม่ออก', () => {
    const rows = [
      row('receipt1.jpg', EXPECT.PASS, res('ok', { amount: 250.5, label: 'รวมสุทธิ', ms: 3400 })),
      row('food.jpg', EXPECT.FAIL, res('notDoc', { reason: 'noDocWords', ms: 1900 })),
      row('later.jpg', EXPECT.NONE, null),
      row('slip.png', EXPECT.NONE, res('skipped', { reason: 'timeout', ms: 30500 })),
    ]
    expect(samplesToTsv(rows)).toBe([
      'file\texpected\tstatus\tverdict\tamount\tlabel\treason\tseconds',
      'receipt1.jpg\tpass\tok\tpass\t250.5\tรวมสุทธิ\t\t3.4',
      'food.jpg\tfail\tnotDoc\tblock\t\t\tnoDocWords\t1.9',
      'slip.png\t\tskipped\tpass\t\t\ttimeout\t30.5',
    ].join('\n'))
  })

  test('ไม่มีผลเลย → เหลือแต่หัวตาราง', () => {
    expect(samplesToTsv([])).toBe('file\texpected\tstatus\tverdict\tamount\tlabel\treason\tseconds')
    expect(samplesToTsv([row('x.jpg', '', null)])).toBe('file\texpected\tstatus\tverdict\tamount\tlabel\treason\tseconds')
  })

  test('ชื่อไฟล์/ข้อความที่มีแท็บหรือขึ้นบรรทัดใหม่ไม่ทำให้คอลัมน์เลื่อน', () => {
    const rows = [row('a\tb\nc.jpg', EXPECT.PASS, res('ok', { amount: 300, label: 'ยอด\tรวม' }))]
    const lines = samplesToTsv(rows).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1].split('\t')).toEqual(['a b c.jpg', 'pass', 'ok', 'pass', '300', 'ยอด รวม', '', '2.0'])
  })

  test('ขึ้นบรรทัดใหม่แบบ Windows (\\r\\n) หรือมีตัวคั่นหลายตัวติดกัน → เหลือช่องว่างเดียว และไม่มีตัวขึ้นบรรทัดหลงเหลือ', () => {
    const rows = [row('ยอด\r\nรวม.jpg', EXPECT.PASS, res('ok', { amount: 300, label: 'สุทธิ\t\t\n\r\nบาท', reason: 'x\ry' }))]
    const out = samplesToTsv(rows)
    expect(out).not.toMatch(/\r/)
    expect(out.split('\n')).toHaveLength(2)
    expect(out.split('\n')[1].split('\t')).toEqual(['ยอด รวม.jpg', 'pass', 'ok', 'pass', '300', 'สุทธิ บาท', 'x y', '2.0'])
  })

  test('ไม่มีเวลา (ms) → ช่องวินาทีว่าง ไม่ใช่ NaN', () => {
    const rows = [row('a.jpg', '', { status: 'ok', amount: 200, label: null, reason: null })]
    expect(samplesToTsv(rows).split('\n')[1]).toBe('a.jpg\t\tok\tpass\t200\t\t\t')
  })
})
