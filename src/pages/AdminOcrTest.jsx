import { useState, useEffect, useRef } from 'react'
import { checkFoodReceipt, releaseReceiptChecker, checkCapability, browserCapabilityEnv, PHASE } from '../receiptOcr'
import { CHECK, DEFAULT_MIN_AMOUNT, describeCheck, receiptRuleText } from '../foodReceipt'
import { EXPECT, summarizeSamples, samplesToTsv } from '../receiptSamples'

// หน้าลับของแอดมิน (ไม่มีในเมนู — เปิดที่ /admin/ocr-test): ลองให้ตัวตรวจใบเสร็จอ่านรูปจริง
//   • ใช้ตัวตรวจ + กติกาตัวเดียวกับที่พนักงานเจอ (receiptOcr.js → foodReceipt.js) ผลที่เห็นจึงตรงกับของจริง
//   • ไม่อัปโหลดรูปไปไหน ไม่เขียน/อ่านฐานข้อมูล — รูปอยู่ในเครื่องที่เปิดหน้านี้เท่านั้น
//   • ไว้ 1) วัดความเร็วบนมือถือจริง (เปิดหน้านี้บนมือถือแอดมิน) 2) ดูข้อความดิบที่ OCR อ่านได้ ไว้ปรับกฎ
//   3) ตัดสินใจก่อนเปิดใช้จริง: ระบุแต่ละรูปว่า "ควรผ่าน/ควรไม่ผ่าน" แล้วดูว่าตัวตรวจบล็อกผิด/หลุดผ่านกี่รูป (receiptSamples.js)
// รูปที่เลือกพร้อมกันหลายรูปจะตรวจทีละรูปตามลำดับ (ตัวตรวจมีตัวอ่านตัวเดียว — ตรวจพร้อมกันไม่ได้)

const TONE_STYLE = {
  ok: { background: '#D1FAE5', color: '#065F46' },
  warn: { background: '#FEF3C7', color: '#92400E' },
  block: { background: '#FEE2E2', color: '#991B1B' },
}

// คำอธิบาย "เหตุผล" (reason) ที่ตัวตรวจ/กติกาส่งมา — ไม่รู้จัก = โชว์รหัสตรงๆ
const REASON_TEXT = {
  noTotal: 'เป็นเอกสารจ่ายเงิน แต่หายอดรวมไม่เจอ',
  implausible: 'พบตัวเลขยอดใหญ่ผิดปกติ — OCR น่าจะอ่านเพี้ยน จึงไม่เชื่อ',
  lowConfidence: 'ข้อความอ่านได้ไม่ชัด (ความมั่นใจต่ำ)',
  noText: 'แทบไม่มีตัวหนังสือในรูป',
  noDocWords: 'มีตัวหนังสือแต่ไม่ใช่เอกสารจ่ายเงิน',
  undecodable: 'เบราว์เซอร์เปิดไฟล์นี้เป็นรูปไม่ได้',
  load: 'โหลดตัวตรวจไม่สำเร็จ (ครั้งแรก — ให้ตรวจอีกครั้ง)',
  loadFailed: 'โหลดตัวตรวจไม่สำเร็จ 2 ครั้งติดกัน → ปล่อยผ่าน',
  previousCrash: 'ครั้งก่อนแท็บค้าง/ล่มกลางทาง → ปล่อยผ่านหนึ่งครั้ง (ตรวจรูปนี้ซ้ำจะอ่านจริง)',
  timeout: 'ใช้เวลาเกินกำหนด → ปล่อยผ่าน',
  error: 'เกิดข้อผิดพลาดที่ไม่คาดคิด → ปล่อยผ่าน',
  noWasm: 'เบราว์เซอร์ไม่มี WebAssembly → ปล่อยผ่าน',
  noWorker: 'เบราว์เซอร์ไม่มี Web Worker → ปล่อยผ่าน',
  noImage: 'เบราว์เซอร์เปิด/วาดรูปไม่ได้ → ปล่อยผ่าน',
  noSimd: 'เบราว์เซอร์ไม่รองรับ WebAssembly SIMD → ปล่อยผ่าน',
}
const reasonText = (reason) => REASON_TEXT[reason] ?? reason

const PHASE_TEXT = { [PHASE.LOADING]: 'กำลังโหลดตัวตรวจ…', [PHASE.READING]: 'กำลังอ่านตัวหนังสือ…' }

const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} วินาที` : '–')
const ratio = (k, n) => (n ? `${k}/${n} (${Math.round((k / n) * 100)}%)` : '–')

const muted = { fontSize: 12, color: 'var(--text-muted)' }

export default function AdminOcrTest() {
  const [threshold, setThreshold] = useState(String(DEFAULT_MIN_AMOUNT))
  const [rows, setRows] = useState([]) // { id, name, size, file, url, expected, state: queued|running|done|cancelled, phase, result }
  const [running, setRunning] = useState(false)
  const [copyMsg, setCopyMsg] = useState('')
  const [capability] = useState(() => checkCapability(browserCapabilityEnv()))
  // เลขรอบของชุดที่กำลังตรวจ — กด "ล้างผล"/ออกจากหน้าแล้วผลที่ยังค้างถูกทิ้ง (clearAll และ unmount เป็นคน +1; ระหว่างตรวจช่องเลือกไฟล์ถูกล็อก
  // จึงเริ่มชุดใหม่ซ้อนชุดที่ยังค้างได้ก็ต่อเมื่อผ่าน clearAll มาแล้วเท่านั้น — การ +1 ใน onPick กับเงื่อนไขอื่นๆ ที่เทียบเลขรอบด้านล่างเป็นชั้นป้องกันซ้อน)
  const runIdRef = useRef(0)
  const nextIdRef = useRef(0)
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  // ออกจากหน้า: หยุดคิว ปล่อยตัวอ่าน (กิน RAM ร้อยกว่า MB) และคืน object URL ของรูปตัวอย่าง
  useEffect(() => () => {
    runIdRef.current += 1
    releaseReceiptChecker()
    rowsRef.current.forEach((r) => { if (r.url) URL.revokeObjectURL(r.url) })
  }, [])

  const patch = (id, change) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...change } : r)))

  const onPick = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = '' // เลือกไฟล์เดิมซ้ำได้
    if (!files.length) return
    const runId = ++runIdRef.current
    const batch = files.map((file) => ({
      id: (nextIdRef.current += 1),
      name: file.name,
      size: file.size,
      file,
      url: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null,
      expected: EXPECT.NONE,
      state: 'queued',
      phase: null,
      result: null,
    }))
    setRows((prev) => [...prev, ...batch])
    setRunning(true)

    for (const row of batch) {
      // ชั้นป้องกันซ้อนกับเงื่อนไขหลังรอผลด้านล่าง: ถึงตรงนี้ได้ก็ต่อเมื่อเงื่อนไขนั้นผ่านมาแล้ว (ไม่มี await คั่น) จึงไม่เคยเป็นจริงลำพังตัวมันเอง
      // — mutation test: เอาออกทีละจุดเทสต์ไม่ล้ม แต่เอาออกทั้งสองจุดเทสต์ล้ม
      if (runIdRef.current !== runId) return
      patch(row.id, { state: 'running' })
      let result
      try {
        result = await checkFoodReceipt(row.file, {
          minAmount: threshold,
          // เลข id ของแถวไม่เคยถูกใช้ซ้ำ → สถานะที่มาช้าหลังล้างผลตกที่แถวที่ไม่มีอยู่แล้วอยู่ดี (เงื่อนไขนี้เป็นชั้นป้องกันซ้อน)
          onPhase: (phase) => { if (runIdRef.current === runId) patch(row.id, { phase }) },
        })
      } catch (err) {
        result = { status: CHECK.SKIPPED, amount: null, label: null, reason: 'error', error: String(err?.message || err), minAmount: threshold }
      }
      if (runIdRef.current !== runId) return
      patch(row.id, { state: result ? 'done' : 'cancelled', phase: null, result })
    }
    setRunning(false)
  }

  const clearAll = () => {
    runIdRef.current += 1
    releaseReceiptChecker()
    rows.forEach((r) => { if (r.url) URL.revokeObjectURL(r.url) })
    setRows([])
    setRunning(false)
    setCopyMsg('')
  }

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(samplesToTsv(rows))
      setCopyMsg('คัดลอกแล้ว — วางลง Excel หรือแชตได้เลย')
    } catch {
      setCopyMsg('คัดลอกไม่สำเร็จ — เบราว์เซอร์ไม่อนุญาตให้เข้าถึงคลิปบอร์ด')
    }
  }

  const summary = summarizeSamples(rows)
  const deviceInfo = [
    navigator.hardwareConcurrency ? `CPU ${navigator.hardwareConcurrency} แกน` : null,
    navigator.deviceMemory ? `RAM ≥ ${navigator.deviceMemory} GB` : null,
  ].filter(Boolean).join(' · ')

  return (
    <div style={{ maxWidth: 860 }}>
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>🧪 ทดลองตรวจใบเสร็จ (หน้าลับของแอดมิน)</div>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 12 }}>
          เลือกรูปเพื่อดูว่าตัวตรวจอ่านได้อะไรและตัดสินอย่างไร (ตัวตรวจและกติกาเดียวกับที่พนักงานเจอ) — <b>ไม่อัปโหลดรูปไปไหน ไม่บันทึกอะไรเลย</b>
          · เปิดหน้านี้บนมือถือจริงเพื่อวัดความเร็ว · เลือกได้หลายรูป ระบบตรวจทีละรูป (รูปแรกรวมเวลาโหลดตัวตรวจ ~8 MB ไว้ด้วย)
        </div>

        <div
          role="status"
          style={{ padding: '8px 12px', borderRadius: 'var(--radius-sm)', fontSize: 13, fontWeight: 600, marginBottom: 14, ...TONE_STYLE[capability.ok ? 'ok' : 'warn'] }}
        >
          {capability.ok
            ? '✅ เครื่องนี้รันตัวตรวจได้'
            : `⚠️ เครื่องนี้รันตัวตรวจไม่ได้: ${reasonText(capability.reason)} (พนักงานที่ใช้เครื่องแบบนี้จะกดยืนยันได้เลย แอดมินดูรูปตอนอนุมัติ)`}
          {deviceInfo && <span style={{ fontWeight: 500 }}> · {deviceInfo}</span>}
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label htmlFor="ocr-threshold" style={{ ...muted, fontWeight: 700, display: 'block', marginBottom: 6 }}>ยอดขั้นต่ำ (บาท)</label>
            <input
              id="ocr-threshold"
              className="input"
              type="number"
              min={1}
              step="0.01"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              style={{ width: 140 }}
            />
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label htmlFor="ocr-files" style={{ ...muted, fontWeight: 700, display: 'block', marginBottom: 6 }}>รูปใบเสร็จ / สลิป / แคปออเดอร์ (เลือกได้หลายรูป)</label>
            <input id="ocr-files" type="file" accept="image/*" multiple disabled={running} onChange={onPick} style={{ fontSize: 13, width: '100%' }} />
          </div>
        </div>
        <div style={{ ...muted, marginTop: 8 }}>กติกาที่พนักงานจะเห็น: {receiptRuleText(threshold)} · เกณฑ์มีผลกับรูปที่ตรวจหลังจากนี้</div>
      </div>

      {rows.length > 0 && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
          <button type="button" className="btn-danger" onClick={clearAll}>{running ? '⏹ หยุดและล้างผล' : '🗑️ ล้างผล'}</button>
          {summary.checked > 0 && <button type="button" className="btn-primary" onClick={copySummary}>📋 คัดลอกสรุป (ตาราง)</button>}
          {copyMsg && <span style={muted}>{copyMsg}</span>}
        </div>
      )}

      {summary.checked > 0 && (
        <div className="card" style={{ marginBottom: 16, fontSize: 13, lineHeight: 1.8 }}>
          <div style={{ fontWeight: 800, marginBottom: 4 }}>
            📊 สรุป: ตรวจแล้ว {summary.checked} รูป
            {summary.skipped > 0 && ` · ตรวจไม่ได้แล้วปล่อยผ่าน ${summary.skipped} รูป`}
          </div>
          <div>ควรผ่านแต่ถูกบล็อก: <b>{ratio(summary.shouldPass.blocked, summary.shouldPass.total)}</b></div>
          <div>ไม่ควรผ่านแต่หลุดผ่าน: <b>{ratio(summary.shouldFail.passed, summary.shouldFail.total)}</b></div>
          {summary.unlabeled > 0 && <div style={muted}>ยังไม่ได้ระบุ "ควรผ่าน/ควรไม่ผ่าน" อีก {summary.unlabeled} รูป — เลือกที่ช่องของแต่ละรูปด้านล่าง</div>}
          {summary.timing && <div>เวลาเฉลี่ย {seconds(summary.timing.avgMs)} · ช้าสุด {seconds(summary.timing.maxMs)}</div>}
          <div style={muted}>เกณฑ์ที่ตกลงกันก่อนเปิดใช้จริง: ควรผ่านแต่ถูกบล็อกไม่เกินประมาณ 1 ใน 10 · ไม่ควรผ่านแล้วถูกบล็อกอย่างน้อยประมาณ 9 ใน 10 (ตัวอย่างน้อย ใช้วิจารณญาณ)</div>
        </div>
      )}

      {rows.map((row) => {
        const verdict = row.result ? describeCheck(row.result) : null
        return (
          <div key={row.id} className="card" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              {row.url && <img src={row.url} alt={row.name} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 10, border: '1.5px solid var(--border)', flexShrink: 0 }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14, wordBreak: 'break-all' }}>{row.name}</div>
                <div style={muted}>{Math.round(row.size / 1024).toLocaleString()} KB</div>
                <select
                  className="input"
                  aria-label={`ผลที่ควรเป็นของ ${row.name}`}
                  value={row.expected}
                  onChange={(e) => patch(row.id, { expected: e.target.value })}
                  style={{ marginTop: 8, width: 'auto', fontSize: 13, padding: '6px 10px' }}
                >
                  <option value={EXPECT.NONE}>ผลที่ควรเป็น: ยังไม่ระบุ</option>
                  <option value={EXPECT.PASS}>ควรผ่าน</option>
                  <option value={EXPECT.FAIL}>ควรไม่ผ่าน</option>
                </select>
              </div>
            </div>

            {row.state === 'queued' && <div style={{ ...muted, marginTop: 10 }}>⏳ รอคิว</div>}
            {row.state === 'running' && <div style={{ marginTop: 10, fontSize: 13, fontWeight: 700 }}><span className="spinner" aria-hidden="true" /> {PHASE_TEXT[row.phase] ?? 'กำลังเตรียมรูป…'}</div>}
            {row.state === 'cancelled' && <div style={{ ...muted, marginTop: 10 }}>ถูกยกเลิก</div>}

            {verdict && (
              <div style={{ marginTop: 10 }}>
                <div style={{ padding: '8px 12px', borderRadius: 'var(--radius-sm)', fontSize: 13, ...TONE_STYLE[verdict.tone] }}>
                  <div style={{ fontWeight: 800 }}>{verdict.pass ? '✅ กดยืนยันได้' : '⛔ กดยืนยันไม่ได้'} — {verdict.title}</div>
                  {verdict.detail && <div style={{ marginTop: 4, fontWeight: 600 }}>{verdict.detail}</div>}
                </div>
                <div style={{ ...muted, marginTop: 8, lineHeight: 1.7 }}>
                  สถานะ <b>{row.result.status}</b>
                  {row.result.amount != null && <> · ยอดที่อ่านได้ <b>{row.result.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</b> บาท</>}
                  {row.result.label && <> · อ่านจากบรรทัด "{row.result.label}"</>}
                  {row.result.confidence != null && <> · ความมั่นใจ OCR {Math.round(row.result.confidence)}%</>}
                  {' '}· ใช้เวลา <b>{seconds(row.result.ms)}</b>
                  {row.result.reason && <><br />เหตุผล: {reasonText(row.result.reason)} <span style={{ opacity: 0.7 }}>({row.result.reason})</span></>}
                  {row.result.error && <><br />ข้อผิดพลาด: {row.result.error}</>}
                </div>
                {row.result.text != null && (
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>ข้อความดิบที่ OCR อ่านได้</summary>
                    <pre style={{ marginTop: 6, padding: 10, background: 'var(--bg)', borderRadius: 10, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 320, overflow: 'auto' }}>{row.result.text || '(ว่าง)'}</pre>
                  </details>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
