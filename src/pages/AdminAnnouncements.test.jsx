import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import { addDoc, getDocs } from 'firebase/firestore'
import { PDFDocument } from 'pdf-lib'
import { uploadFileToCloudinary } from '../cloudinary'
import AdminAnnouncements from './AdminAnnouncements'

// ทดสอบการแนบ PDF หลายหน้าจากหน้าแอดมิน: เพดานขนาด/จำนวนหน้า, อัปไฟล์ทั้งเล่มครั้งเดียว, บันทึก pageCount ลงประกาศ
// Firebase / Cloudinary / pdf-lib ถูกจำลองไว้ (กฎเพดานเองทดสอบที่ src/announcementPdf.test.js)
jest.mock('../firebase', () => ({ db: { fake: 'db' } }))
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), query: jest.fn(), orderBy: jest.fn(), getDocs: jest.fn(),
  addDoc: jest.fn(), deleteDoc: jest.fn(), doc: jest.fn(),
}))
jest.mock('../cloudinary', () => ({ uploadFileToCloudinary: jest.fn() }))
jest.mock('pdf-lib', () => ({ PDFDocument: { load: jest.fn() } }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // CRA resetMocks ล้าง implementation ของ mock ทุกเทสต์ จึงต้องตั้งค่าใหม่ทุกครั้ง
  getDocs.mockResolvedValue({ docs: [] })
  addDoc.mockResolvedValue({ id: 'new' })
  uploadFileToCloudinary.mockResolvedValue('https://res.cloudinary.com/demo/image/upload/v1/flyer.pdf')
  PDFDocument.load.mockResolvedValue({ getPageCount: () => 3 })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const render = async () => { await act(async () => { root.render(<AdminAnnouncements />) }); await flush() }
const text = () => container.textContent
const buttonWith = (label) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label))

// ช่องแบบควบคุม (controlled input) ของ React: ตั้งค่าผ่าน setter ของต้นแบบ แล้วส่ง input event ให้ React รับรู้
const typeInto = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// เลือกไฟล์: jsdom ไม่ให้กำหนด input.files ตรง ๆ จึงกำหนดเองแล้วส่ง change event
const chooseFile = async (file) => {
  const input = container.querySelector('input[type="file"]')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
}

const fakePdf = (size = 1024) => ({ name: 'flyer.pdf', size, arrayBuffer: async () => new ArrayBuffer(8) })

// เปิดฟอร์ม "+ เพิ่มประกาศ" แล้วกรอกหัวข้อกับเนื้อหา
const openFormAndFill = async () => {
  await render()
  await act(async () => { buttonWith('+ เพิ่มประกาศ').click() })
  await flush()
  typeInto(container.querySelector('input.input'), 'ใบปลิวโปรโมชัน')
  typeInto(container.querySelector('textarea.input'), 'รายละเอียด')
}

// กดโพสต์: ส่ง submit ที่ตัวฟอร์มโดยตรง
const submit = async () => {
  const form = container.querySelector('form')
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  await flush()
}

test('แนบ PDF 3 หน้า: อัปไฟล์ทั้งเล่มครั้งเดียว และบันทึก pageCount = 3 ลงประกาศ', async () => {
  await openFormAndFill()
  await chooseFile(fakePdf())
  await submit()
  expect(uploadFileToCloudinary).toHaveBeenCalledTimes(1)
  expect(uploadFileToCloudinary).toHaveBeenCalledWith(expect.objectContaining({ name: 'flyer.pdf' }))
  expect(addDoc.mock.calls[0][1]).toEqual(expect.objectContaining({
    title: 'ใบปลิวโปรโมชัน',
    pdfUrl: 'https://res.cloudinary.com/demo/image/upload/v1/flyer.pdf',
    pdfName: 'flyer.pdf',
    pageCount: 3,
  }))
})

test('PDF เกิน 30 หน้า: ไม่อัปและไม่บันทึก แล้วแจ้งเหตุผลในฟอร์ม', async () => {
  PDFDocument.load.mockResolvedValue({ getPageCount: () => 31 })
  await openFormAndFill()
  await chooseFile(fakePdf())
  await submit()
  expect(uploadFileToCloudinary).not.toHaveBeenCalled()
  expect(addDoc).not.toHaveBeenCalled()
  expect(text()).toContain('รองรับสูงสุด 30 หน้าต่อไฟล์ (ไฟล์นี้มี 31 หน้า)')
})

test('ไฟล์เกิน 10 MB: ไม่เปิดไฟล์เพื่อนับหน้า ไม่อัป และแจ้งขนาดในฟอร์ม', async () => {
  await openFormAndFill()
  await chooseFile(fakePdf(11 * 1024 * 1024))
  await submit()
  expect(PDFDocument.load).not.toHaveBeenCalled()
  expect(uploadFileToCloudinary).not.toHaveBeenCalled()
  expect(addDoc).not.toHaveBeenCalled()
  expect(text()).toContain('ไฟล์ใหญ่เกินไป (สูงสุด 10 MB ไฟล์นี้ 11 MB)')
})

test('ไม่แนบ PDF: บันทึกประกาศโดยไม่มีฟิลด์ของ PDF และไม่เรียกอัปโหลด', async () => {
  await openFormAndFill()
  await submit()
  expect(uploadFileToCloudinary).not.toHaveBeenCalled()
  const payload = addDoc.mock.calls[0][1]
  expect(payload).toEqual(expect.objectContaining({ title: 'ใบปลิวโปรโมชัน', body: 'รายละเอียด' }))
  expect(payload).not.toHaveProperty('pdfUrl')
  expect(payload).not.toHaveProperty('pageCount')
})
