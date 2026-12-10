import { useState, useEffect, Fragment } from 'react'
import { collection, query, orderBy, getDocs, doc, runTransaction, addDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import {
  APPROVAL_STATUS,
  isRejectedTx,
  getTxDisplayStatus,
  getTxStatusBadgeClass,
  calcSpentPoints,
  calcNetPoints,
  formatThaiDateTime,
} from '../utils/transactions'

export default function AdminHistory() {
  const { profile, user } = useAuth()
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [logs, setLogs] = useState([])
  const [showLogs, setShowLogs] = useState(false)
  // Edit modal
  const [editTx, setEditTx] = useState(null)
  const [editEffect, setEditEffect] = useState(0) // ยอดที่กระทบพนักงาน (+ เพิ่ม / - ลด)
  const [editNote, setEditNote] = useState('')
  const [editReward, setEditReward] = useState('') // ชื่อรางวัลของรายการ
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  // Add modal (เพิ่มรายการแลกเอง)
  const [employees, setEmployees] = useState([])
  const [addModal, setAddModal] = useState(false)
  const [addForm, setAddForm] = useState({ employeeId: '', rewardName: '', points: '' })
  // เก็บ key พนักงานที่ "เปิด" ดูรายการแลกอยู่ (คลิกชื่อเพื่อเปิด/ปิด)
  const [expanded, setExpanded] = useState(new Set())
  const toggleExpand = (key) => {
    setExpanded(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  useEffect(() => { fetchTx(); fetchLogs(); fetchEmployees() }, [])

  const fetchEmployees = async () => {
    const snap = await getDocs(collection(db, 'employees'))
    setEmployees(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.role !== 'admin'))
  }

  const fetchTx = async () => {
    const q = query(collection(db, 'transactions'), orderBy('createdAt', 'desc'))
    const snap = await getDocs(q)
    setTransactions(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    setLoading(false)
  }

  const fetchLogs = async () => {
    try {
      const q = query(collection(db, 'auditLogs'), orderBy('at', 'desc'))
      const snap = await getDocs(q)
      setLogs(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    } catch { setLogs([]) }
  }

  // บันทึก log การแก้ไข/ลบ (เก็บถาวร แก้ไม่ได้)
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

  const openEdit = (t) => {
    setEditTx(t)
    setEditEffect(-(t.pointsUsed ?? 0)) // แปลงเป็นยอดที่กระทบพนักงาน
    setEditNote(t.note ?? '')
    setEditReward(t.rewardName ?? '')
  }

  const saveEdit = async () => {
    if (!editTx) return
    setSaving(true)
    try {
      const newEffect = Number(editEffect)
      const outcome = await runTransaction(db, async (tx) => {
        const txRef = doc(db, 'transactions', editTx.id)
        const txSnap = await tx.get(txRef)
        if (!txSnap.exists()) throw new Error('ไม่พบรายการนี้แล้ว')
        const live = txSnap.data()
        const liveRejected = isRejectedTx(live)
        const liveOldEffect = -(live.pointsUsed ?? 0)
        const liveDelta = liveRejected ? 0 : newEffect - liveOldEffect

        let empSnap = null
        const empRef = live.employeeId ? doc(db, 'employees', live.employeeId) : null
        if (empRef && !liveRejected) empSnap = await tx.get(empRef)

        // รายการที่ปฏิเสธไปแล้วคืนแต้มครบแล้ว → ห้ามแก้แต้ม/ห้ามกระทบยอดพนักงาน
        if (liveRejected) {
          tx.update(txRef, {
            note: editNote,
            rewardName: editReward,
            editedAt: new Date(),
          })
          return { liveRejected: true, liveOldEffect, liveDelta: 0 }
        }

        // ปรับยอดสะสมของพนักงานตามส่วนต่าง
        if (empRef && empSnap?.exists() && liveDelta !== 0) {
          const newPts = Math.max(0, (empSnap.data().points ?? 0) + liveDelta)
          tx.update(empRef, { points: newPts })
        }
        tx.update(txRef, {
          pointsUsed: -newEffect,
          note: editNote,
          rewardName: editReward,
          editedAt: new Date(),
        })
        return { liveRejected: false, liveOldEffect, liveDelta }
      })
      const rewardChanged = (editTx.rewardName ?? '') !== editReward
      const pointDetail = outcome.liveRejected
        ? 'รายการปฏิเสธแล้ว (ไม่เปลี่ยนแต้ม)'
        : `แต้ม ${outcome.liveOldEffect.toLocaleString()} → ${newEffect.toLocaleString()}` +
          (outcome.liveDelta !== 0 ? ` (ปรับยอดพนักงาน ${outcome.liveDelta > 0 ? '+' : ''}${outcome.liveDelta.toLocaleString()})` : '')
      await writeLog('แก้ไข', { ...editTx, rewardName: editReward },
        (rewardChanged ? `รางวัล "${editTx.rewardName ?? '-'}" → "${editReward}" · ` : '') +
        pointDetail +
        (editNote ? ` · โน้ต: ${editNote}` : ''))
      setEditTx(null)
      setMsg('แก้ไขรายการเรียบร้อย!')
      setTimeout(() => setMsg(''), 3000)
      fetchTx()
      fetchLogs()
    } catch (e) {
      setMsg('เกิดข้อผิดพลาด: ' + e.message)
    } finally {
      setSaving(false)
    }
  }

  const deleteTx = async (t) => {
    const rejected = isRejectedTx(t)
    const refund = t.pointsUsed ?? 0
    const confirmMsg = rejected
      ? `ลบประวัตินี้?\n${t.employeeName} · ${t.rewardName}\n• รายการนี้ถูกปฏิเสธและคืนแต้มไปแล้ว (จะลบเฉพาะประวัติ ไม่คืนแต้ม/สต็อกซ้ำ)`
      : `ลบรายการนี้?\n${t.employeeName} · ${t.rewardName}\n` +
        (refund > 0 ? `• คืนแต้ม ${refund.toLocaleString()} ให้พนักงาน\n`
          : refund < 0 ? `• หักแต้ม ${Math.abs(refund).toLocaleString()} จากพนักงาน\n` : '') +
        (t.rewardId ? '• คืนสต็อกรางวัล +1 (หากจำกัดจำนวน)' : '')
    if (!window.confirm(confirmMsg)) return
    try {
      const outcome = await runTransaction(db, async (tx) => {
        const txRef = doc(db, 'transactions', t.id)
        const txSnap = await tx.get(txRef)
        if (!txSnap.exists()) throw new Error('รายการนี้ถูกลบไปแล้ว')
        const live = txSnap.data()
        const liveRejected = isRejectedTx(live)
        const liveRefund = live.pointsUsed ?? 0

        const empRef = live.employeeId ? doc(db, 'employees', live.employeeId) : null
        const rwRef = live.rewardId ? doc(db, 'rewards', live.rewardId) : null
        const empSnap = (!liveRejected && empRef) ? await tx.get(empRef) : null
        const rwSnap = (!liveRejected && rwRef) ? await tx.get(rwRef) : null

        let stockRestored = false
        if (!liveRejected) {
          // คืนแต้มให้พนักงาน (ย้อนผลของรายการ)
          if (empRef && empSnap?.exists() && liveRefund !== 0) {
            tx.update(empRef, { points: Math.max(0, (empSnap.data().points ?? 0) + liveRefund) })
          }
          // คืนสต็อกรางวัล (ข้ามรางวัลแบบไม่จำกัด)
          if (rwRef && rwSnap?.exists() && !rwSnap.data().unlimited) {
            tx.update(rwRef, { stock: (rwSnap.data().stock ?? 0) + 1 })
            stockRestored = true
          }
        }
        tx.delete(txRef)
        return { liveRejected, liveRefund, stockRestored }
      })
      const logDetail = outcome.liveRejected
        ? 'ลบเฉพาะประวัติ (รายการปฏิเสธแล้ว ไม่คืนแต้ม/สต็อกซ้ำ)'
        : 'ลบรายการ' +
          (outcome.liveRefund > 0 ? ` · คืนแต้ม ${outcome.liveRefund.toLocaleString()}` : outcome.liveRefund < 0 ? ` · หักแต้ม ${Math.abs(outcome.liveRefund).toLocaleString()}` : '') +
          (outcome.stockRestored ? ' · คืนสต็อก +1' : '')
      await writeLog('ลบ', t, logDetail)
      setMsg(outcome.liveRejected ? 'ลบประวัติรายการที่ปฏิเสธแล้ว (ไม่คืนแต้มซ้ำ)' : 'ลบรายการและคืนแต้มเรียบร้อย!')
      setTimeout(() => setMsg(''), 3000)
      fetchTx()
      fetchLogs()
    } catch (e) {
      setMsg('เกิดข้อผิดพลาด: ' + e.message)
    }
  }

  // เพิ่มรายการแลกให้พนักงานเอง (admin) — หักแต้ม + สร้าง transaction แบบ atomic
  const saveAdd = async () => {
    const emp = employees.find(e => e.id === addForm.employeeId)
    const name = addForm.rewardName.trim()
    const pts = Number(addForm.points) || 0
    if (!emp) { setMsg('⚠️ กรุณาเลือกพนักงาน'); return }
    if (!name) { setMsg('⚠️ กรุณาใส่ชื่อรางวัล'); return }
    setSaving(true)
    try {
      const txRef = doc(collection(db, 'transactions'))
      await runTransaction(db, async (tx) => {
        const empRef = doc(db, 'employees', emp.id)
        const empSnap = await tx.get(empRef)
        if (pts !== 0 && empSnap.exists()) {
          tx.update(empRef, { points: Math.max(0, (empSnap.data().points ?? 0) - pts) })
        }
        tx.set(txRef, {
          employeeId: emp.id,
          employeeName: emp.name,
          rewardId: null,
          rewardName: name,
          pointsUsed: pts,            // บวก = ใช้แต้ม (หักจากพนักงาน)
          createdAt: new Date(),
          status: 'สำเร็จ',
          approval: APPROVAL_STATUS.APPROVED, // admin เพิ่มเอง = อนุมัติเลย
          addedByAdmin: true,
        })
      })
      await writeLog('เพิ่ม', { id: txRef.id, employeeName: emp.name, rewardName: name },
        `เพิ่มรายการแลก "${name}" (${pts.toLocaleString()} แต้ม)`)
      setAddModal(false)
      setAddForm({ employeeId: '', rewardName: '', points: '' })
      setMsg('เพิ่มรายการเรียบร้อย!')
      setTimeout(() => setMsg(''), 3000)
      fetchTx(); fetchLogs()
    } catch (e) {
      setMsg('เกิดข้อผิดพลาด: ' + e.message)
    } finally {
      setSaving(false)
    }
  }

  const filtered = transactions.filter(t =>
    t.employeeName?.toLowerCase().includes(search.toLowerCase()) ||
    t.rewardName?.toLowerCase().includes(search.toLowerCase())
  )

  const totalPts = calcNetPoints(filtered)
  const editIsRejected = isRejectedTx(editTx)
  const delta = editIsRejected ? 0 : Number(editEffect) - (-(editTx?.pointsUsed ?? 0))

  // แยกประวัติเป็นกลุ่มตามพนักงานแต่ละคน (เรียงชื่อ ก-ฮ, รายการในกลุ่มยังเรียงล่าสุดก่อนตามเดิม)
  const grouped = Object.values(
    filtered.reduce((acc, t) => {
      const key = t.employeeId ?? t.employeeName ?? '-'
      if (!acc[key]) acc[key] = { key, employeeName: t.employeeName ?? '-', list: [] }
      acc[key].list.push(t)
      return acc
    }, {})
  )
    .map(g => ({
      ...g,
      subtotal: calcNetPoints(g.list),
      // แต้มที่ใช้ไปจากการแลกรางวัลจริง (มี rewardId) + รายการที่ admin บันทึกแทนให้ (addedByAdmin) ไม่รวมรายการที่ปฏิเสธและไม่รวมปรับแต้มธรรมดา — ตรงกับ "แต้มที่ใช้ไป" ในหน้าประวัติของพนักงาน
      spent: calcSpentPoints(g.list),
    }))
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'th'))

  return (
    <>

      {msg && (
        <div
          style={{
            background: msg.startsWith('เกิดข้อผิดพลาด') || msg.startsWith('⚠️') ? '#FEE2E2' : '#D1FAE5',
            color: msg.startsWith('เกิดข้อผิดพลาด') || msg.startsWith('⚠️') ? '#991B1B' : '#065F46',
            padding: '12px 18px',
            borderRadius: 'var(--radius-sm)',
            marginBottom: 16,
            fontWeight: 700,
          }}
        >
          {msg.startsWith('เกิดข้อผิดพลาด') || msg.startsWith('⚠️') ? '⚠️' : '✅'} {msg}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 20, flexWrap: 'wrap' }}>
        <input className="input" style={{ maxWidth: 300 }} placeholder="🔍 ค้นหาชื่อ / รางวัล..." value={search} onChange={e => setSearch(e.target.value)} />
        <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
          พบ {filtered.length} รายการ · รวม {totalPts.toLocaleString()} แต้ม
        </div>
        <button className="btn-primary" style={{ marginLeft: 'auto', padding: '8px 16px', fontSize: 13 }} onClick={() => { setAddForm({ employeeId: '', rewardName: '', points: '' }); setAddModal(true) }}>
          ➕ เพิ่มรายการ
        </button>
        <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 13 }} onClick={() => setShowLogs(v => !v)}>
          📋 บันทึกการแก้ไข ({logs.length})
        </button>
      </div>

      {/* Audit log */}
      {showLogs && (
        <div className="card" style={{ marginBottom: 20, padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '12px 18px', borderBottom: '2px solid var(--border)', fontWeight: 800, fontSize: 14 }}>📋 บันทึกการแก้ไข / อนุมัติ / ลบรายการ</div>
          {logs.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>ยังไม่มีบันทึก</div>
          ) : (
            <div style={{ maxHeight: 320, overflowY: 'auto' }}>
              {logs.map(l => {
                const isReset = l.action === 'reset_points'
                const actionLabel = isReset ? 'รีเซ็ตแต้ม' : l.action
                const badgeClass = l.action === 'อนุมัติ'
                  ? 'badge-success'
                  : (l.action === 'ลบ' || l.action === 'ปฏิเสธ' || isReset)
                    ? 'badge-danger'
                    : 'badge-warn'
                const title = isReset
                  ? '♻️ รีเซ็ตแต้มทั้งระบบ'
                  : `${l.employeeName} · 🎁 ${l.rewardName}`
                return (
                <div key={l.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
                  <span className={`badge ${badgeClass}`} style={{ flexShrink: 0 }}>{actionLabel}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{l.detail}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                      โดย {l.by} · {l.at?.toDate?.()?.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) ?? ''}
                    </div>
                  </div>
                </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>กำลังโหลด...</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>รางวัล / รายละเอียด</th>
                <th style={{ textAlign: 'right' }}>เพิ่ม/ลดแต้ม</th>
                <th>วันที่ / เวลา</th>
                <th style={{ textAlign: 'center' }}>สถานะ</th>
                <th style={{ textAlign: 'center' }}>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 32 }}>ไม่พบรายการ</td></tr>
              ) : grouped.map(g => {
                const isOpen = expanded.has(g.key)
                return (
                <Fragment key={g.key}>
                  <tr onClick={() => toggleExpand(g.key)} style={{ cursor: 'pointer' }}>
                    <td colSpan={5} style={{ background: 'var(--bg)', padding: '10px 14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .15s', display: 'inline-block', width: 12 }}>▶</span>
                        <div className="avatar" style={{ width: 26, height: 26, fontSize: 11, flexShrink: 0 }}>{g.employeeName?.[0]}</div>
                        <span style={{ fontWeight: 800, color: 'var(--primary-dark)', fontSize: 13 }}>{g.employeeName}</span>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 600, fontSize: 12 }}>({g.list.length} รายการ)</span>
                        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--primary-dark)' }}>
                            ⭐ แต้มที่ใช้ไป {g.spent.toLocaleString()}
                          </span>
                          <span style={{ fontWeight: 700, fontSize: 12, color: g.subtotal > 0 ? 'var(--text-muted)' : '#065F46' }}>
                            รวมสุทธิ {g.subtotal > 0 ? `-${g.subtotal.toLocaleString()}` : `+${Math.abs(g.subtotal).toLocaleString()}`}
                          </span>
                        </span>
                      </div>
                    </td>
                  </tr>
                  {isOpen && g.list.map(t => {
                    const rejected = isRejectedTx(t)
                    return (
                    <tr key={t.id} style={rejected ? { opacity: 0.78 } : undefined}>
                      <td style={{ fontSize: 13 }}>
                        🎁 {t.rewardId
                          ? `แลกแต้ม ${t.rewardName}`
                          : (t.rewardName === 'ปรับแต้มโดย Admin' ? 'เพิ่มแต้มโดย Admin' : t.rewardName)}
                        {t.note && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>📝 {t.note}</div>}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 800, color: rejected ? 'var(--text-muted)' : 'var(--primary-dark)' }}>
                        {rejected ? (
                          <>
                            <span style={{ textDecoration: 'line-through' }}>
                              -{t.pointsUsed?.toLocaleString()}
                            </span>
                            <div style={{ fontSize: 10, fontWeight: 600 }}>คืนแต้มแล้ว</div>
                          </>
                        ) : (
                          t.pointsUsed > 0 ? `-${t.pointsUsed?.toLocaleString()}` : `+${Math.abs(t.pointsUsed ?? 0).toLocaleString()}`
                        )}
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {formatThaiDateTime(t.createdAt)}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span className={`badge ${getTxStatusBadgeClass(t)}`}>
                          {getTxDisplayStatus(t)}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                          <button className="btn-primary" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => openEdit(t)}>✏️ แก้ไข</button>
                          <button className="btn-danger" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => deleteTx(t)}>🗑️ ลบ</button>
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit modal */}
      {editTx && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div className="card" style={{ maxWidth: 400, width: '100%', padding: 28 }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>✏️ แก้ไขรายการ</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20 }}>{editTx.employeeName}</div>

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>ชื่อรางวัล (เปลี่ยนได้ถ้าของหมด/เปลี่ยนรายการ)</label>
            <input className="input" value={editReward} onChange={e => setEditReward(e.target.value)} style={{ marginBottom: 12 }} placeholder="เช่น บัตรกำนัล 200 บาท" />

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>แต้ม (+ เพิ่มให้พนักงาน / - หักจากพนักงาน)</label>
            <input
              className="input"
              type="number"
              value={editEffect}
              onChange={e => setEditEffect(e.target.value)}
              disabled={editIsRejected}
              style={{ marginBottom: editIsRejected ? 8 : 12, ...(editIsRejected ? { opacity: 0.65, cursor: 'not-allowed' } : {}) }}
              placeholder="เช่น 100 หรือ -50"
            />
            {editIsRejected && (
              <div style={{ background: '#FEF3C7', color: '#92400E', padding: '8px 12px', borderRadius: 'var(--radius-sm)', marginBottom: 12, fontSize: 12, fontWeight: 600 }}>
                🔒 รายการนี้ถูกปฏิเสธและคืนแต้มไปแล้ว ไม่สามารถแก้ไขแต้มได้ (แก้ได้เฉพาะชื่อรายการและรายละเอียด)
              </div>
            )}

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>รายละเอียด</label>
            <input className="input" value={editNote} onChange={e => setEditNote(e.target.value)} style={{ marginBottom: 16 }} placeholder="เช่น แก้ไขยอดผิด / โบนัสพิเศษ" />

            {delta !== 0 && (
              <div style={{ background: delta > 0 ? '#D1FAE5' : '#FEE2E2', color: delta > 0 ? '#065F46' : '#991B1B', padding: '10px 14px', borderRadius: 'var(--radius-sm)', marginBottom: 16, fontSize: 13, fontWeight: 700 }}>
                {delta > 0 ? '➕' : '➖'} ยอดสะสมของพนักงานจะถูกปรับ {delta > 0 ? '+' : ''}{delta.toLocaleString()} แต้ม
              </div>
            )}

            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn-danger" style={{ flex: 1 }} onClick={() => setEditTx(null)} disabled={saving}>ยกเลิก</button>
              <button className="btn-primary" style={{ flex: 1, padding: '10px' }} onClick={saveEdit} disabled={saving}>{saving ? 'กำลังบันทึก...' : 'บันทึก'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Add modal — เพิ่มรายการแลกให้พนักงานเอง */}
      {addModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div className="card" style={{ maxWidth: 400, width: '100%', padding: 28 }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>➕ เพิ่มรายการแลก</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20 }}>บันทึกการแลกของรางวัลให้พนักงาน (หักแต้มให้อัตโนมัติ)</div>

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>พนักงาน *</label>
            <select className="input" value={addForm.employeeId} onChange={e => setAddForm(f => ({ ...f, employeeId: e.target.value }))} style={{ marginBottom: 12 }}>
              <option value="" disabled>เลือกพนักงาน</option>
              {employees.map(e => (
                <option key={e.id} value={e.id}>{e.name} ({e.department}) · {e.points?.toLocaleString() ?? 0} แต้ม</option>
              ))}
            </select>

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>ชื่อรางวัล *</label>
            <input className="input" value={addForm.rewardName} onChange={e => setAddForm(f => ({ ...f, rewardName: e.target.value }))} style={{ marginBottom: 12 }} placeholder="เช่น บัตรกำนัล 200 บาท" />

            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>แต้มที่ใช้ (หักจากพนักงาน)</label>
            <input className="input" type="number" min={0} value={addForm.points} onChange={e => setAddForm(f => ({ ...f, points: e.target.value }))} style={{ marginBottom: 16 }} placeholder="เช่น 350 (ใส่ 0 ถ้าไม่หักแต้ม)" />

            {Number(addForm.points) > 0 && addForm.employeeId && (() => {
              const emp = employees.find(e => e.id === addForm.employeeId)
              const newPts = Math.max(0, (emp?.points ?? 0) - Number(addForm.points))
              return (
                <div style={{ background: '#FEE2E2', color: '#991B1B', padding: '10px 14px', borderRadius: 'var(--radius-sm)', marginBottom: 16, fontSize: 13, fontWeight: 700 }}>
                  ➖ แต้มของ {emp?.name} จะเหลือ {newPts.toLocaleString()} แต้ม
                </div>
              )
            })()}

            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn-danger" style={{ flex: 1 }} onClick={() => setAddModal(false)} disabled={saving}>ยกเลิก</button>
              <button className="btn-primary" style={{ flex: 1, padding: '10px' }} onClick={saveAdd} disabled={saving}>{saving ? 'กำลังบันทึก...' : 'เพิ่มรายการ'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
