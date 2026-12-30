import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getDocs } from 'firebase/firestore'
import Announcements from './Announcements'

jest.mock('../firebase', () => ({ db: {} }))
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { email: 'employee@example.com' } }) }))
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), query: jest.fn(), orderBy: jest.fn(), getDocs: jest.fn(),
}))

describe('employee announcements', () => {
  let container
  let root

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    jest.resetAllMocks()
  })

  it('shows multiple announcements, navigates between them, and retains PDF links', async () => {
    getDocs.mockResolvedValue({ docs: [
      { id: 'new', data: () => ({ title: 'ประกาศล่าสุด', body: 'เนื้อหาแรก', pdfUrl: 'https://example.com/upload/test.pdf', pdfName: 'test.pdf' }) },
      { id: 'old', data: () => ({ title: 'ประกาศก่อนหน้า', body: 'เนื้อหาสอง' }) },
    ] })
    await act(async () => root.render(<Announcements />))

    const list = container.querySelector('.announcements-list')
    expect(list.querySelectorAll('article')).toHaveLength(2)
    expect(list.textContent).toContain('ประกาศล่าสุด')
    expect(list.textContent).toContain('ประกาศก่อนหน้า')
    expect(list.querySelector('a').getAttribute('href')).toBe('https://example.com/upload/test.pdf')
    expect(container.textContent).toContain('ประกาศ 1 / 2')

    list.scrollTo = jest.fn()
    list.getBoundingClientRect = () => ({ left: 0 })
    list.children[0].getBoundingClientRect = () => ({ left: -300 })
    list.children[1].getBoundingClientRect = () => ({ left: 0 })
    await act(async () => list.dispatchEvent(new Event('scroll', { bubbles: true })))
    expect(container.textContent).toContain('ประกาศ 2 / 2')
    expect(container.querySelector('[aria-label="ประกาศถัดไป"]').disabled).toBe(true)

    await act(async () => container.querySelector('[aria-label="ประกาศก่อนหน้า"]').click())
    expect(list.scrollTo).toHaveBeenCalledWith({ left: -300, behavior: 'smooth' })
    expect(container.textContent).toContain('ประกาศ 1 / 2')
  })

  it('shows a single announcement without unnecessary navigation controls', async () => {
    getDocs.mockResolvedValue({ docs: [{ id: 'only', data: () => ({ title: 'ประกาศเดียว', body: 'รายละเอียด' }) }] })
    await act(async () => root.render(<Announcements />))
    expect(container.textContent).toContain('ประกาศเดียว')
    expect(container.querySelector('.announcements-navigation')).toBeNull()
  })

  it('วาดทุกหน้าของ PDF หลายหน้าเรียงจากหน้า 1 ส่วนประกาศเก่าที่ไม่มี pageCount วาดหน้าเดียว', async () => {
    getDocs.mockResolvedValue({ docs: [
      { id: 'multi', data: () => ({ title: 'ใบปลิว 3 หน้า', body: 'x', pdfUrl: 'https://res.cloudinary.com/demo/image/upload/v1/flyer.pdf', pdfName: 'flyer.pdf', pageCount: 3 }) },
      { id: 'old', data: () => ({ title: 'ประกาศเก่า', body: 'y', pdfUrl: 'https://res.cloudinary.com/demo/image/upload/v1/old.pdf' }) },
    ] })
    await act(async () => root.render(<Announcements />))

    const [multiCard, oldCard] = container.querySelectorAll('article')
    const srcsOf = (card) => [...card.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(srcsOf(multiCard)).toEqual([
      'https://res.cloudinary.com/demo/image/upload/pg_1,w_1200,q_auto/v1/flyer.jpg',
      'https://res.cloudinary.com/demo/image/upload/pg_2,w_1200,q_auto/v1/flyer.jpg',
      'https://res.cloudinary.com/demo/image/upload/pg_3,w_1200,q_auto/v1/flyer.jpg',
    ])
    expect(srcsOf(oldCard)).toEqual(['https://res.cloudinary.com/demo/image/upload/pg_1,w_1200,q_auto/v1/old.jpg'])
  })

  it('แสดงตัวการ์ตูนประกาศแยกชั้นคลื่นเสียงและแตะให้ตะโกนซ้ำได้ก่อนกลับสู่สถานะหายใจเบาๆ', async () => {
    jest.useFakeTimers()
    try {
      getDocs.mockResolvedValue({ docs: [] })
      await act(async () => root.render(<Announcements />))

      const mascot = container.querySelector('button.announcement-mascot')
      expect(mascot).not.toBeNull()
      const layerSrcs = [...mascot.querySelectorAll('img')].map(img => img.getAttribute('src'))
      expect(layerSrcs).toEqual([
        '/iconmegaphone-body.webp',
        '/iconmegaphone-ray1.webp',
        '/iconmegaphone-ray2.webp',
        '/iconmegaphone-ray3.webp',
      ])
      expect(mascot.className).not.toContain('is-shouting-')

      // แตะครั้งแรก → เล่นแอนิเมชันตะโกนชุด a
      await act(async () => mascot.click())
      expect(mascot.className).toContain('is-shouting-a')

      // แตะซ้ำระหว่างกำลังตะโกน → สลับเป็นชุด b เพื่อรีสตาร์ตทันทีและรีเซ็ตเวลา
      await act(async () => { jest.advanceTimersByTime(300) })
      await act(async () => mascot.click())
      expect(mascot.className).toContain('is-shouting-b')
      expect(mascot.className).not.toContain('is-shouting-a')

      // ผ่านไป 500ms หลังแตะครั้งที่สอง ยังต้องอยู่ในจังหวะตะโกน (ยังไม่หลุดจาก timer รอบแรก)
      await act(async () => { jest.advanceTimersByTime(500) })
      expect(mascot.className).toContain('is-shouting-b')

      // ครบระยะ 740ms → กลับสู่จังหวะหายใจเบาๆ
      await act(async () => { jest.advanceTimersByTime(240) })
      expect(mascot.className).not.toContain('is-shouting-')
    } finally {
      jest.useRealTimers()
    }
  })
})
