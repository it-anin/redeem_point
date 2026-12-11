import { DEFAULT_MIN_AMOUNT } from './foodReceipt'
import {
  EMPTY_PROOF_FORM,
  PROOF_KIND,
  proofFieldsFromForm,
  proofFormFromReward,
  proofRequirement,
  resolveMinReceiptAmount,
  resolveProofKind,
} from './rewardProof'

// ตารางกรณีทั้งหมดพิมพ์เองในเทสต์ (ไม่วนตามค่าในซอร์ส) — ถ้าค่าในซอร์สถูกแก้ เทสต์ต้องพัง

describe('PROOF_KIND', () => {
  test('ค่าที่เก็บลง Firestore (แก้ชื่อค่า = ข้อมูลเดิมในฐานข้อมูลหายความหมาย)', () => {
    expect(PROOF_KIND).toEqual({ ANY: 'any', FOOD_RECEIPT: 'foodReceipt' })
    expect(Object.isFrozen(PROOF_KIND)).toBe(true)
  })
})

describe('resolveProofKind', () => {
  test.each([
    ['foodReceipt', 'foodReceipt'],
    ['any', 'any'],
  ])('%j → %s', (input, expected) => {
    expect(resolveProofKind(input)).toBe(expected)
  })

  // ค่าที่ไม่รู้จัก = 'any' เสมอ: ด่านตรวจเปิดเฉพาะเมื่อสะกดถูกเป๊ะ
  test.each([[undefined], [null], [''], ['FoodReceipt'], ['foodreceipt'], ['food'], [' foodReceipt'], ['receipt'], [1], [true], [{}], [['foodReceipt']]])(
    'ค่าที่ไม่รู้จัก %j → any',
    (input) => {
      expect(resolveProofKind(input)).toBe('any')
    },
  )
})

describe('resolveMinReceiptAmount', () => {
  test.each([
    [200, 200],
    [300, 300],
    [1, 1],
    [0.01, 0.01],
    [150.5, 150.5],
    [1_000_000, 1_000_000],
    ['300', 300],
    [' 250 ', 250],
    ['150.5', 150.5],
    ['1e3', 1000],
  ])('%j → %s', (input, expected) => {
    expect(resolveMinReceiptAmount(input)).toBe(expected)
  })

  // ค่าที่หายไป/ใช้ไม่ได้ = 200 (ไม่ใช่ 0!) — Number(null)/Number('')/Number(false)/Number([]) ล้วนได้ 0 ซึ่งจะทำให้ "ผ่านทุกใบ"
  test.each([
    [undefined],
    [null],
    [''],
    ['   '],
    [false],
    [true],
    [0],
    ['0'],
    [-1],
    ['-5'],
    [-0.01],
    [NaN],
    [Infinity],
    [-Infinity],
    ['Infinity'],
    ['abc'],
    ['12abc'],
    [[]],
    [[500]],
    [{}],
    [{ valueOf: () => 500 }],
  ])('ค่าที่ใช้ไม่ได้ %j → 200', (input) => {
    expect(resolveMinReceiptAmount(input)).toBe(200)
  })

  test('ค่าเริ่มต้นตรงกับของโมดูลกฎ (foodReceipt) และเป็น 200', () => {
    expect(DEFAULT_MIN_AMOUNT).toBe(200)
    expect(resolveMinReceiptAmount(undefined)).toBe(DEFAULT_MIN_AMOUNT)
  })
})

describe('proofRequirement — รางวัลนี้ต้องแนบหลักฐานอย่างไร', () => {
  const NONE = { required: false, kind: 'any', minAmount: null }

  test.each([
    ['ไม่มีรางวัล (undefined)', undefined],
    ['ไม่มีรางวัล (null)', null],
    ['รางวัลว่าง', {}],
    ['requireProof = false', { requireProof: false }],
    ['requireProof = 0', { requireProof: 0 }],
    ['requireProof ไม่ได้ตั้ง แต่ค้าง proofKind = foodReceipt (ติ๊กออกแล้ว ต้องไม่มีด่านใดๆ)', { proofKind: 'foodReceipt', minReceiptAmount: 300 }],
    ['requireProof = false แต่ค้าง foodReceipt', { requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: 300 }],
  ])('ไม่ต้องแนบ: %s', (name, reward) => {
    expect(proofRequirement(reward)).toEqual(NONE)
  })

  test.each([
    ['รางวัลเดิม (ไม่มี proofKind) — พฤติกรรมเดิมทุกอย่าง', { requireProof: true }],
    ['proofKind = any', { requireProof: true, proofKind: 'any' }],
    ['proofKind แปลก', { requireProof: true, proofKind: 'receipt' }],
    ['proofKind = null', { requireProof: true, proofKind: null }],
    ['any แต่ค้างยอดขั้นต่ำเก่า (ต้องไม่ถูกใช้)', { requireProof: true, proofKind: 'any', minReceiptAmount: 500 }],
  ])('แนบรูปอะไรก็ได้: %s', (name, reward) => {
    expect(proofRequirement(reward)).toEqual({ required: true, kind: 'any', minAmount: null })
  })

  test.each([
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 }, 300],
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '350' }, 350],
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 150.5 }, 150.5],
    [{ requireProof: true, proofKind: 'foodReceipt' }, 200], //                    ไม่ได้ตั้งยอด → 200
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: null }, 200], // null ต้องไม่กลายเป็น 0
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '' }, 200],
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 0 }, 200],
    [{ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: -50 }, 200],
    [{ requireProof: 1, proofKind: 'foodReceipt', minReceiptAmount: 300 }, 300], //   requireProof เป็น truthy ก็นับว่าต้องแนบ (เหมือนที่หน้าแลกเดิมอ่าน)
  ])('ตรวจใบเสร็จ: %j → ขั้นต่ำ %s บาท', (reward, expectedMin) => {
    expect(proofRequirement(reward)).toEqual({ required: true, kind: 'foodReceipt', minAmount: expectedMin })
  })
})

describe('ฟอร์มรางวัลฝั่งแอดมิน', () => {
  test('ค่าตั้งต้นของรางวัลใหม่: ไม่ต้องแนบ · รูปอะไรก็ได้ · ยอดขั้นต่ำ "200" (สตริงสำหรับช่องตัวเลข)', () => {
    expect(EMPTY_PROOF_FORM).toEqual({ requireProof: false, proofKind: 'any', minReceiptAmount: '200' })
    expect(Object.isFrozen(EMPTY_PROOF_FORM)).toBe(true)
  })

  test.each([
    ['รางวัลเดิมที่ไม่ต้องแนบ', { name: 'กาแฟ' }, { requireProof: false, proofKind: 'any', minReceiptAmount: '200' }],
    ['รางวัลเดิมที่ต้องแนบรูป (ไม่มีฟิลด์ใหม่)', { requireProof: true }, { requireProof: true, proofKind: 'any', minReceiptAmount: '200' }],
    ['ค่าอาหาร ยอด 300', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '300' }],
    ['ค่าอาหาร ยอดทศนิยม', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 150.5 }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '150.5' }],
    ['ค่าอาหาร แต่ยอดหาย', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: null }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '200' }],
    ['ติ๊กออกแต่ค้างค่าอาหาร (เปิดฟอร์มต้องเห็นค่าที่เก็บไว้ ไม่ใช่ถูกล้าง)', { requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: 400 }, { requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: '400' }],
    ['proofKind แปลก', { requireProof: true, proofKind: 'zzz' }, { requireProof: true, proofKind: 'any', minReceiptAmount: '200' }],
  ])('proofFormFromReward: %s', (name, reward, expected) => {
    expect(proofFormFromReward(reward)).toEqual(expected)
  })

  test('proofFormFromReward รับ undefined/null ได้ (ไม่โยน error)', () => {
    expect(proofFormFromReward(undefined)).toEqual({ requireProof: false, proofKind: 'any', minReceiptAmount: '200' })
    expect(proofFormFromReward(null)).toEqual({ requireProof: false, proofKind: 'any', minReceiptAmount: '200' })
  })

  test.each([
    ['ไม่ต้องแนบ', { requireProof: false, proofKind: 'any', minReceiptAmount: '200' }, { requireProof: false, proofKind: 'any', minReceiptAmount: 200 }],
    ['แนบรูปอะไรก็ได้', { requireProof: true, proofKind: 'any', minReceiptAmount: '200' }, { requireProof: true, proofKind: 'any', minReceiptAmount: 200 }],
    ['ค่าอาหาร ยอด 300', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '300' }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 }],
    ['ค่าอาหาร ยอดทศนิยม', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '150.5' }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 150.5 }],
    ['ยอดว่าง → 200 (ไม่ใช่ 0)', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '' }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 200 }],
    ['ยอดติดลบ → 200', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '-5' }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 200 }],
    ['ยอดเป็น 0 → 200', { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '0' }, { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 200 }],
    ['ติ๊กออกแต่ยังเลือกค่าอาหาร → เก็บค่าตามฟอร์ม (หน้าแลกไม่สนเพราะ requireProof = false)', { requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: '500' }, { requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: 500 }],
    ['ชนิดแปลก → any', { requireProof: true, proofKind: 'x', minReceiptAmount: '300' }, { requireProof: true, proofKind: 'any', minReceiptAmount: 300 }],
    ['requireProof เป็น truthy → true จริง', { requireProof: 1, proofKind: 'any', minReceiptAmount: '200' }, { requireProof: true, proofKind: 'any', minReceiptAmount: 200 }],
  ])('proofFieldsFromForm: %s', (name, form, expected) => {
    expect(proofFieldsFromForm(form)).toEqual(expected)
  })

  test('proofFieldsFromForm เขียนครบสามฟิลด์เสมอ และฟิลด์ยอดเป็น "ตัวเลข" (ไม่ใช่สตริง)', () => {
    const out = proofFieldsFromForm({})
    expect(Object.keys(out).sort()).toEqual(['minReceiptAmount', 'proofKind', 'requireProof'])
    expect(typeof out.minReceiptAmount).toBe('number')
    expect(out).toEqual({ requireProof: false, proofKind: 'any', minReceiptAmount: 200 })
  })

  test('เปิดฟอร์มแก้ไขแล้วบันทึกทันที ไม่ทำให้ค่าเปลี่ยน (round trip) — และรางวัลเก่าได้ฟิลด์ใหม่ครบ', () => {
    const rewards = [
      { requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: 300 },
      { requireProof: true, proofKind: 'any', minReceiptAmount: 200 },
      { requireProof: false, proofKind: 'any', minReceiptAmount: 200 },
    ]
    for (const r of rewards) expect(proofFieldsFromForm(proofFormFromReward(r))).toEqual(r)
    expect(proofFieldsFromForm(proofFormFromReward({ requireProof: true }))).toEqual({ requireProof: true, proofKind: 'any', minReceiptAmount: 200 })
  })

  test('ฟอร์ม → Firestore → หน้าแลก: ค่าที่แอดมินตั้งคือค่าที่พนักงานเจอ', () => {
    const saved = proofFieldsFromForm({ requireProof: true, proofKind: 'foodReceipt', minReceiptAmount: '250' })
    expect(proofRequirement(saved)).toEqual({ required: true, kind: 'foodReceipt', minAmount: 250 })
    // สวิตช์ปิดฉุกเฉิน: สลับกลับเป็น any → ด่านหายทันที แต่ยังต้องแนบรูป
    const killed = proofFieldsFromForm({ requireProof: true, proofKind: 'any', minReceiptAmount: '250' })
    expect(proofRequirement(killed)).toEqual({ required: true, kind: 'any', minAmount: null })
    // ติ๊ก "ต้องแนบรูป" ออก → ไม่ต้องแนบเลย
    const off = proofFieldsFromForm({ requireProof: false, proofKind: 'foodReceipt', minReceiptAmount: '250' })
    expect(proofRequirement(off).required).toBe(false)
  })
})
