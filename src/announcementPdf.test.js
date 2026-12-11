import {
  MAX_PDF_BYTES, MAX_PDF_PAGES, pageCountOf, pageImageUrl, pdfPageCountError, pdfSizeError,
} from './announcementPdf'

const PDF_URL = 'https://res.cloudinary.com/demo/image/upload/v1700000000/flyer.pdf'

describe('ตรวจขนาดไฟล์ PDF', () => {
  test('ขนาดเท่าเพดานยังผ่าน แต่เกินแม้แค่ 1 ไบต์ไม่ผ่าน', () => {
    expect(pdfSizeError(MAX_PDF_BYTES)).toBeNull()
    expect(pdfSizeError(MAX_PDF_BYTES + 1)).toContain('ไฟล์ใหญ่เกินไป')
  })

  test('ข้อความ error บอกขนาดของไฟล์นั้นด้วย', () => {
    expect(pdfSizeError(11 * 1024 * 1024)).toBe('ไฟล์ใหญ่เกินไป (สูงสุด 10 MB ไฟล์นี้ 11 MB)')
  })
})

describe('ตรวจจำนวนหน้า PDF', () => {
  test('ตั้งแต่ 1 หน้าถึงเพดานผ่านหมด', () => {
    expect(pdfPageCountError(1)).toBeNull()
    expect(pdfPageCountError(MAX_PDF_PAGES)).toBeNull()
  })

  test('0 หน้า และเกินเพดานไม่ผ่าน', () => {
    expect(pdfPageCountError(0)).not.toBeNull()
    expect(pdfPageCountError(MAX_PDF_PAGES + 1)).toBe('รองรับสูงสุด 30 หน้าต่อไฟล์ (ไฟล์นี้มี 31 หน้า)')
  })
})

describe('จำนวนหน้าที่ต้องวาดของประกาศ', () => {
  test('ประกาศที่มี pageCount ใช้ค่านั้น', () => {
    expect(pageCountOf({ pageCount: 5 })).toBe(5)
  })

  test('ประกาศเก่า (ไม่มี pageCount) หรือค่าที่ไม่ใช่จำนวนเต็มบวก ถือว่า 1 หน้า', () => {
    expect(pageCountOf({})).toBe(1)
    expect(pageCountOf(undefined)).toBe(1)
    expect(pageCountOf({ pageCount: 0 })).toBe(1)
    expect(pageCountOf({ pageCount: 2.5 })).toBe(1)
    expect(pageCountOf({ pageCount: '3' })).toBe(1)
  })
})

describe('URL รูปของแต่ละหน้า', () => {
  test('หน้า n ใช้ pg_n และเปลี่ยนนามสกุลเป็น .jpg', () => {
    expect(pageImageUrl(PDF_URL, 1)).toBe('https://res.cloudinary.com/demo/image/upload/pg_1,w_1200,q_auto/v1700000000/flyer.jpg')
    expect(pageImageUrl(PDF_URL, 3)).toBe('https://res.cloudinary.com/demo/image/upload/pg_3,w_1200,q_auto/v1700000000/flyer.jpg')
  })
})
