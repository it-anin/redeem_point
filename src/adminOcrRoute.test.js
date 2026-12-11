import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act as domAct } from 'react-dom/test-utils'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { Sidebar, MobileNav } from './components/Sidebar'

// ทางเข้าหน้าลับ /admin/ocr-test (App.jsx): เฉพาะแอดมิน และต้องไม่มีลิงก์ในเมนูใดเลย
// ใช้ App.jsx จริง (router + guard จริง) · จำลองแค่ AuthContext, Layout/DeviceGate และตัวหน้า (เป็นป้ายบอกว่าเป็นหน้าไหน — ไม่ลาก Firebase เข้ามา)
const mockAuth = { user: { email: 'admin@x' }, profile: { role: 'admin', name: 'Admin', code: 'A1' }, logout: jest.fn() }
jest.mock('./context/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => mockAuth,
}))
function mockPage(label) {
  const React = require('react')
  return () => React.createElement('div', null, `PAGE:${label}`)
}
function mockPassThrough() {
  const React = require('react')
  return ({ children }) => React.createElement(React.Fragment, null, children)
}
function mockLayout() {
  const React = require('react')
  const { Outlet } = require('react-router-dom')
  return () => React.createElement(Outlet)
}
jest.mock('./announcementsCache', () => ({ getAnnouncementIds: jest.fn() })) // Sidebar ดึงมาใช้ (เลขแดงประกาศ) — ตัวจริงลาก Firebase เข้ามา
jest.mock('./components/Layout', () => mockLayout())
jest.mock('./components/DeviceGate', () => mockPassThrough())
jest.mock('./pages/Login', () => mockPage('login'))
jest.mock('./pages/Dashboard', () => mockPage('dashboard'))
jest.mock('./pages/Announcements', () => mockPage('announcements'))
jest.mock('./pages/History', () => mockPage('history'))
jest.mock('./pages/Admin', () => mockPage('admin'))
jest.mock('./pages/AdminEmployees', () => mockPage('admin-employees'))
jest.mock('./pages/AdminRewards', () => mockPage('admin-rewards'))
jest.mock('./pages/AdminApprovals', () => mockPage('admin-approvals'))
jest.mock('./pages/AdminAnnouncements', () => mockPage('admin-announcements'))
jest.mock('./pages/AdminHistory', () => mockPage('admin-history'))
jest.mock('./pages/AdminOcrTest', () => mockPage('ocr-test'))
jest.mock('./pages/MobilePreview', () => mockPage('preview'))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const act = React.act ?? domAct

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockAuth.user = { email: 'admin@x' }
  mockAuth.profile = { role: 'admin', name: 'Admin', code: 'A1' }
  mockAuth.logout.mockResolvedValue(undefined) // CRA resetMocks ล้างทุกเทสต์
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  window.history.pushState({}, '', '/')
})

const visit = async (path) => {
  window.history.pushState({}, '', path)
  await act(async () => { root.render(<App />) })
}
const text = () => container.textContent

describe('เปิดหน้าลับ /admin/ocr-test', () => {
  test('แอดมินเปิดได้', async () => {
    await visit('/admin/ocr-test')
    expect(text()).toBe('PAGE:ocr-test')
    expect(window.location.pathname).toBe('/admin/ocr-test')
  })

  test('พนักงาน (ไม่ใช่แอดมิน) ถูกส่งกลับหน้าหลักของพนักงาน ไม่เห็นหน้านี้', async () => {
    mockAuth.profile = { role: 'employee', name: 'Emp', code: 'E1' }
    await visit('/admin/ocr-test')
    expect(text()).not.toContain('ocr-test')
    expect(text()).toBe('PAGE:dashboard')
    expect(window.location.pathname).toBe('/dashboard')
  })

  test('โปรไฟล์ยังโหลดไม่เสร็จ: ยังไม่แสดงหน้านี้ (ไม่แวบให้เห็นก่อนรู้สิทธิ์)', async () => {
    mockAuth.profile = null
    await visit('/admin/ocr-test')
    expect(text()).toBe('')
  })

  test('ยังไม่ได้ล็อกอิน: ไปหน้าล็อกอิน', async () => {
    mockAuth.user = null
    mockAuth.profile = null
    await visit('/admin/ocr-test')
    expect(text()).toBe('PAGE:login')
    expect(window.location.pathname).toBe('/login')
  })

  test('หน้าเมนูเดิมของแอดมินยังเปิดได้ตามปกติ (เพิ่มหน้าใหม่ไม่ทำเส้นทางอื่นพัง)', async () => {
    await visit('/admin/history')
    expect(text()).toBe('PAGE:admin-history')
  })
})

describe('เมนูไม่มีลิงก์ไปหน้าลับ', () => {
  const hrefsOf = (element) => [...element.querySelectorAll('a')].map((a) => a.getAttribute('href'))
  const renderIn = async (node) => { await act(async () => { root.render(<MemoryRouter>{node}</MemoryRouter>) }) }

  test.each([
    ['แถบเมนูข้างของแอดมิน (Sidebar)', <Sidebar />],
    ['เมนูลิ้นชักของแอดมิน (MobileNav)', <MobileNav isOpen onClose={() => {}} />],
  ])('%s', async (_name, node) => {
    await renderIn(node)
    const hrefs = hrefsOf(container)
    expect(hrefs).toEqual(expect.arrayContaining(['/admin', '/admin/employees', '/admin/rewards', '/admin/approvals', '/admin/announcements', '/admin/history', '/admin/preview']))
    expect(hrefs.filter((h) => h.includes('ocr'))).toEqual([])
  })
})
