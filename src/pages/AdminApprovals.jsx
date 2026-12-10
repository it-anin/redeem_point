import { useState, useEffect, useRef } from 'react'
import { collection, getDocs, doc, runTransaction, addDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import { APPROVAL_STATUS, formatThaiDateTime } from '../utils/transactions'

const STATUS = APPROVAL_STATUS

export default function AdminApprovals() {
  const { profile, user } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState(STATUS.PENDING)
  const [msg, setMsg] = useState({ type: '', text: '' })
  const [busyId, setBusyId] = useState(null)
  const busyRef = useRef(false)

  useEffect(() => { fetchItems() }, [])

  const showNotice = (type, text) => {
    setMsg({ type, text })
    setTimeout(() => setMsg(curr => (curr.text === text ? { type: '', text: '' } : curr)), 4000)
  }

  const writeLog = async (action, t, detail) => {
    try {
      await addDoc(collection(db, 'auditLogs'), {
        action,
        txId: t.id,
        employeeName: t.employeeName ?? '',
        rewardName: t.rewardName ?? '',
        detail,
        by: profile?.name || profile?.email || user?.email || 'admin',
        at: new Date(),
      })
    } catch { /* ไม่ให้ log ที่พลาดมาขัดการทำงานหลัก */ }
  }

  const fetchItems = async () => {
    const snap = await getDocs(collection(db, 'transactions'))
    const toMs = (t) => t.createdAt?.toMillis?.() ?? (t.createdAt instanceof Date ? t.createdAt.getTime() : 0)
    const list = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(t => t.rewardId) // เฉพาะรายการที่พนักงานแลกของ
      .map(t => ({ ...t, approval: t.approval ?? STATUS.PENDING }))
      .sort((a, b) => toMs(b) - toMs(a))
    setItems(list)
    setLoading(false)
  }

  const approve = async (t) => {
    if (busyRef.current) return
    if (!window.confirm(`ยืนยันอนุมัติการแลก "${t.rewardName}" ของ ${t.employeeName}?`)) return
    busyRef.current = true
    setBusyId(t.id)
    try {
      await runTransaction(db, async (tx) => {
        const txRef = doc(db, 'transactions', t.id)
        const txSnap = await tx.get(txRef)
        if (!txSnap.exists()) throw new Error('ไม่พบรายการนี้แล้ว')
        const currentApproval = txSnap.data().approval ?? STATUS.PENDING
        if (currentApproval !== STATUS.PENDING) {
          throw new Error(`รายการนี้มีสถานะ "${currentApproval}" อยู่แล้ว`)
        }
        tx.update(txRef, { approval: STATUS.APPROVED })
      })
      await writeLog('อนุมัติ', t, `อนุมัติรายการแลก "${t.rewardName}" (${(t.pointsUsed ?? 0).toLocaleString()} แต้ม)`)
      showNotice('success', `อนุมัติ "${t.rewardName}" ของ ${t.employeeName} แล้ว`)
      await fetchItems()
    } catch (e) {
      showNotice('error', 'เกิดข้อผิดพลาด: ' + e.message)
      await fetchItems()
    } finally {
      busyRef.current = false
      setBusyId(null)
    }
  }

  const reject = async (t) => {
    if (busyRef.current) return
    if (!window.confirm(`ปฏิเสธการแลก "${t.rewardName}" ของ ${t.employeeName}?\nจะคืนแต้ม ${(t.pointsUsed ?? 0).toLocaleString()} และคืนสต็อก +1 (หากจำกัดจำนวน)`)) return
    busyRef.current = true
    setBusyId(t.id)
    try {
      const outcome = await runTransaction(db, async (tx) => {
        const txRef = doc(db, 'transactions', t.id)
        const txSnap = await tx.get(txRef)
        if (!txSnap.exists()) throw new Error('ไม่พบรายการนี้แล้ว')
        const live = txSnap.data()
        const currentApproval = live.approval ?? STATUS.PENDING
        if (currentApproval !== STATUS.PENDING) {
          throw new Error(`รายการนี้มีสถานะ "${currentApproval}" อยู่แล้ว`)
        }
        const empRef = live.employeeId ? doc(db, 'employees', live.employeeId) : null
        const rwRef = live.rewardId ? doc(db, 'rewards', live.rewardId) : null
        const empSnap = empRef ? await tx.get(empRef) : null
        const rwSnap = rwRef ? await tx.get(rwRef) : null
        const refundPts = live.pointsUsed ?? 0
        if (empRef && empSnap?.exists() && refundPts !== 0) {
          tx.update(empRef, { points: Math.max(0, (empSnap.data().points ?? 0) + refundPts) })
        }
        let stockRestored = false
        if (rwRef && rwSnap?.exists() && !rwSnap.data().unlimited) {
          tx.update(rwRef, { stock: (rwSnap.data().stock ?? 0) + 1 })
          stockRestored = true
        }
        tx.update(txRef, { approval: STATUS.REJECTED, status: STATUS.REJECTED })
        return { refundPts, stockRestored }
      })
      await writeLog(
        'ปฏิเสธ',
        t,
        `ปฏิเสธรายการแลก "${t.rewardName}" · คืนแต้ม ${outcome.refundPts.toLocaleString()}` +
        (outcome.stockRestored ? ' · คืนสต็อก +1' : '')
      )
      showNotice('success', `ปฏิเสธและคืนแต้มให้ ${t.employeeName} แล้ว`)
      await fetchItems()
    } catch (e) {
      showNotice('error', 'เกิดข้อผิดพลาด: ' + e.message)
      await fetchItems()
    } finally {
      busyRef.current = false
      setBusyId(null)
    }
  }

  const filtered = filter === 'all' ? items : items.filter(t => t.approval === filter)
  const pendingCount = items.filter(t => t.approval === STATUS.PENDING).length

  const badgeClass = (s) =>
    s === STATUS.APPROVED ? 'badge-success' : s === STATUS.REJECTED ? 'badge-danger' : 'badge-warn'

  return (
    <>

      {msg.text && (
        <div
          role={msg.type === 'error' ? 'alert' : 'status'}
          style={{
            background: msg.type === 'error' ? '#FEE2E2' : '#D1FAE5',
            color: msg.type === 'error' ? '#991B1B' : '#065F46',
            padding: '12px 18px',
            borderRadius: 'var(--radius-sm)',
            marginBottom: 16,
            fontWeight: 700,
          }}
        >
          {msg.type === 'error' ? '⚠️' : '✅'} {msg.text}
        </div>
      )}

      {/* Filter */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        {[
          { k: STATUS.PENDING, label: `รออนุมัติ (${pendingCount})` },
          { k: STATUS.APPROVED, label: 'อนุมัติแล้ว' },
          { k: STATUS.REJECTED, label: 'ปฏิเสธ' },
          { k: 'all', label: 'ทั้งหมด' },
        ].map(f => (
          <button key={f.k} className="btn-primary" style={{ opacity: filter === f.k ? 1 : 0.55, padding: '8px 16px', fontSize: 13 }} onClick={() => setFilter(f.k)}>
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>กำลังโหลด...</div>
      ) : filtered.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📭</div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>ไม่มีรายการ</div>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>พนักงาน</th>
                <th>รางวัล</th>
                <th style={{ textAlign: 'right' }}>แต้ม</th>
                <th>วันที่ / เวลา</th>
                <th style={{ textAlign: 'center' }}>สถานะ</th>
                <th style={{ textAlign: 'center' }}>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(t => (
                <tr key={t.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="avatar" style={{ width: 30, height: 30, fontSize: 11 }}>{t.employeeName?.[0]}</div>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>{t.employeeName}</span>
                    </div>
                  </td>
                  <td style={{ fontSize: 13 }}>
                    🎁 {t.rewardName}
                    {t.proofUrl && (
                      <div style={{ marginTop: 6 }}>
                        <a href={t.proofUrl} target="_blank" rel="noreferrer">
                          <img src={t.proofUrl} alt="หลักฐาน" style={{ width: 70, height: 70, objectFit: 'cover', borderRadius: 8, border: '1.5px solid var(--border)' }} />
                        </a>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>📎 แตะเพื่อดูหลักฐาน</div>
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 800, color: 'var(--primary-dark)' }}>{t.pointsUsed?.toLocaleString()}</td>
                  <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {formatThaiDateTime(t.createdAt)}
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <span className={`badge ${badgeClass(t.approval)}`}>{t.approval}</span>
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    {t.approval === STATUS.PENDING ? (
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                        <button
                          className="btn-primary"
                          style={{ padding: '6px 12px', fontSize: 12 }}
                          disabled={busyId !== null}
                          onClick={() => approve(t)}
                        >
                          {busyId === t.id ? 'กำลังบันทึก...' : '✅ อนุมัติ'}
                        </button>
                        <button
                          className="btn-danger"
                          style={{ padding: '6px 12px', fontSize: 12 }}
                          disabled={busyId !== null}
                          onClick={() => reject(t)}
                        >
                          ↩️ ปฏิเสธ
                        </button>
                      </div>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
