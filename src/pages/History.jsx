import { useState, useEffect } from 'react'
import { collection, query, where, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import { isRedemption, isRejected, spentOf } from '../pointsLedger'
import {
  getTxDisplayStatus,
  getTxStatusBadgeClass,
  formatThaiDateTime,
} from '../utils/transactions'

export default function History() {
  const { user } = useAuth()
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetch = async () => {
      const q = query(
        collection(db, 'transactions'),
        where('employeeId', '==', user.email)
      )
      const snap = await getDocs(q)
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      // เรียงใหม่ล่าสุดก่อนฝั่ง client (เลี่ยงการต้องสร้าง composite index)
      const ms = (t) => t?.createdAt?.toMillis?.() ?? (t?.createdAt instanceof Date ? t.createdAt.getTime() : 0)
      rows.sort((a, b) => ms(b) - ms(a))
      setTransactions(rows)
      setLoading(false)
    }
    fetch()
  }, [user.email])

  // การแลกรางวัลเอง (มี rewardId) + รายการที่ admin บันทึกแทนให้ (addedByAdmin) — ไม่รวม admin ปรับแต้ม และไม่รวมแถว "เพิ่มแต้ม" ที่ปุ่มเพิ่มรายการเวอร์ชันเก่าสร้าง
  // (addedByAdmin เหมือนกันแต่ pointsUsed ติดลบ → เดิมโผล่เป็น "--500" และหักลด "แต้มที่ใช้ไป") ดู pointsLedger.js
  const redeemed = transactions.filter(isRedemption)
  // แต้มที่ใช้ไป = ไม่รวมรายการที่ถูกปฏิเสธ (คืนแต้มให้แล้ว) — แถวที่ปฏิเสธยังโชว์ในรายการพร้อมป้ายและขีดฆ่าแต้ม
  const totalSpent = spentOf(transactions)

  return (
    <>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/iconcheck.webp" alt="" style={{ width: 100, height: 100, objectFit: 'contain', flexShrink: 0 }} />
          <div className="speech-bubble" style={{ padding: '5px 10px' }}>
            <img src="/texthistory.png" alt="" className="img-glow" style={{ maxWidth: 170, height: 'auto', objectFit: 'contain', display: 'block' }} />
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="stats-grid" style={{ gridTemplateColumns: '1fr', maxWidth: 280, margin: '0 auto 24px' }}>
        <div className="stat-card shine-sweep" style={{ textAlign: 'center', background: 'radial-gradient(circle at 30% 20%, #FFF3DA, #FBD3B9)' }}>
          <div className="stat-emoji">⭐</div>
          <div className="stat-num">{totalSpent.toLocaleString()}</div>
          <div className="stat-label">แต้มที่ใช้ไป</div>
        </div>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>กำลังโหลด...</div>
      ) : redeemed.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>🎁</div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>ยังไม่มีประวัติ</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>ลองแลกรางวัลดูได้เลย!</div>
        </div>
      ) : (
        <div className="hist-list">
          {redeemed.map(t => {
            const rejected = isRejected(t)
            return (
              <div key={t.id} className="hist-item" style={rejected ? { opacity: 0.78 } : undefined}>
                <div className="hist-icon">🎁</div>
                <div className="hist-info">
                  <div className="hist-name">{t.rewardName}</div>
                  <div className="hist-date">
                    {formatThaiDateTime(t.createdAt, { month: 'long' })}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <div
                    className="hist-pts neg"
                    style={rejected ? { color: 'var(--text-muted)', textDecoration: 'line-through', opacity: 0.65 } : undefined}
                  >
                    -{t.pointsUsed?.toLocaleString()}
                  </div>
                  {rejected && (
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 600 }}>คืนแต้มแล้ว</div>
                  )}
                  <span className={`badge ${getTxStatusBadgeClass(t)}`}>{getTxDisplayStatus(t)}</span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
