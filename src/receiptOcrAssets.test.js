// ตรวจ "ไฟล์ OCR ที่ฝังกับเว็บ" (public/static/ocr/<เวอร์ชัน>/) — ไม่ได้ทดสอบ OCR แต่กันของพังเงียบๆ ก่อน deploy:
//   • ไฟล์ครบ ไม่เพี้ยนแม้ไบต์เดียว (เช่น Windows แปลงปลายบรรทัด / ไฟล์ถูกแก้)  • พาธในโค้ดชี้ไปที่ไฟล์ที่มีอยู่จริง
//   • firebase.json ยังตั้งแคช immutable ให้ /static/** (ไฟล์เหล่านี้พึ่งแคช — โหลดครั้งแรก ~7.9 MB)  • .gitattributes ยังกันการแปลงปลายบรรทัด
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { OCR_ASSETS, OCR_ASSET_VERSION } from './receiptOcr'

const ROOT = path.resolve(__dirname, '..')
const DIR = path.join(ROOT, 'public', 'static', 'ocr', OCR_ASSET_VERSION)
const EXPECTED_FILES = ['eng.traineddata.gz', 'tesseract-core-simd-lstm.wasm.js', 'tha.traineddata.gz', 'worker.min.js']

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const readSums = () =>
  fs
    .readFileSync(path.join(DIR, 'SHA256SUMS'), 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^([0-9a-f]{64}) [ *](.+)$/)
      if (!m) throw new Error(`บรรทัด SHA256SUMS อ่านไม่ได้: ${line}`)
      return { hash: m[1], name: m[2] }
    })

// พาธที่เบราว์เซอร์ขอ (/static/ocr/...) → ไฟล์ในโฟลเดอร์ public (PUBLIC_URL ว่างในเทสต์)
const publicFile = (urlPath) => path.join(ROOT, 'public', urlPath.replace(/^\//, ''))

describe('ไฟล์ OCR ที่ฝังกับเว็บ', () => {
  test('โฟลเดอร์เวอร์ชันตรงกับ OCR_ASSET_VERSION ในโค้ด และมีแค่ไฟล์ที่รู้จัก (+ README + SHA256SUMS)', () => {
    expect(fs.existsSync(DIR)).toBe(true)
    expect(fs.readdirSync(DIR).sort()).toEqual([...EXPECTED_FILES, 'README.md', 'SHA256SUMS'].sort())
  })

  test('SHA256SUMS ครบทั้งสี่ไฟล์ และลายนิ้วมือตรงกับไฟล์จริง (ไฟล์ไม่เพี้ยน)', () => {
    const sums = readSums()
    expect(sums.map((s) => s.name).sort()).toEqual(EXPECTED_FILES)
    for (const { hash, name } of sums) {
      expect({ name, sha256: sha256(path.join(DIR, name)) }).toEqual({ name, sha256: hash })
    }
  })

  test('ข้อมูลภาษาเป็นไฟล์ gzip จริง (ขึ้นต้น 1f 8b) และไฟล์ใหญ่พอ — ไม่ใช่ไฟล์ว่าง/หน้า error ที่เซฟมา', () => {
    for (const lang of OCR_ASSETS.langs) {
      const buf = fs.readFileSync(path.join(DIR, `${lang}.traineddata.gz`))
      expect([buf[0], buf[1]]).toEqual([0x1f, 0x8b])
      expect(buf.length).toBeGreaterThan(500_000)
    }
    expect(fs.statSync(path.join(DIR, 'tesseract-core-simd-lstm.wasm.js')).size).toBeGreaterThan(1_000_000)
    expect(fs.statSync(path.join(DIR, 'worker.min.js')).size).toBeGreaterThan(10_000)
  })

  test('พาธที่โค้ดใช้ (OCR_ASSETS) ชี้ไปที่ไฟล์ที่มีอยู่จริงทุกตัว', () => {
    expect(fs.existsSync(publicFile(OCR_ASSETS.workerPath))).toBe(true)
    expect(fs.existsSync(publicFile(OCR_ASSETS.corePath))).toBe(true)
    for (const lang of OCR_ASSETS.langs) {
      expect(fs.existsSync(publicFile(`${OCR_ASSETS.langPath}/${lang}.traineddata.gz`))).toBe(true)
    }
  })

  test('firebase.json: /static/** เสิร์ฟแบบ immutable (ไฟล์ OCR ในโฟลเดอร์เวอร์ชันพึ่งแคชนี้ — ถ้าถูกถอด ทุกครั้งที่แลกจะดาวน์โหลด ~7.9 MB ใหม่)', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'))
    const rule = cfg.hosting.headers.find((h) => h.source === '/static/**')
    expect(rule).toBeDefined()
    const cacheControl = rule.headers.find((h) => h.key.toLowerCase() === 'cache-control')
    expect(cacheControl.value).toMatch(/immutable/)
    expect(cacheControl.value).toMatch(/max-age=31536000/)
  })

  test('.gitattributes: ไฟล์ใน public/static/ocr ไม่ถูกแปลงปลายบรรทัด (Windows autocrlf ทำให้ .wasm.js เพี้ยน)', () => {
    const attrs = fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8')
    expect(attrs).toMatch(/^\/public\/static\/ocr\/\*\* binary$/m)
  })
})
