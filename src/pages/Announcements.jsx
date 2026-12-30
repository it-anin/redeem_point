import { useState, useEffect, useRef } from 'react'
import { collection, query, orderBy, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import { setAnnouncementIds } from '../announcementsCache'
import { pageCountOf, pageImageUrl } from '../announcementPdf'

const SHOUT_DURATION_MS = 740

export default function Announcements() {
  const { user } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [shoutPhase, setShoutPhase] = useState(null) // null = หายใจเบาๆ, 'a' | 'b' = สลับเพื่อแตะตะโกนซ้ำได้ทันที
  const listRef = useRef(null)
  const shoutTimerRef = useRef(null)

  useEffect(() => () => {
    clearTimeout(shoutTimerRef.current)
  }, [])

  const triggerMascotShout = () => {
    clearTimeout(shoutTimerRef.current)
    setShoutPhase(prev => (prev === 'a' ? 'b' : 'a'))
    shoutTimerRef.current = setTimeout(() => {
      setShoutPhase(null)
    }, SHOUT_DURATION_MS)
  }

  useEffect(() => {
    const fetch = async () => {
      try {
        const q = query(collection(db, 'announcements'), orderBy('createdAt', 'desc'))
        const snap = await getDocs(q)
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        setItems(list)
        setAnnouncementIds(list.map(a => a.id)) // ให้เลขแดงที่แถบเมนูล่างใช้รายการล่าสุดชุดเดียวกัน ไม่ต้องอ่านซ้ำ
        // บันทึกว่าอ่านประกาศทั้งหมดแล้ว (เคลียร์ badge)
        if (user?.email) {
          localStorage.setItem(`announcementsSeen_${user.email}`, JSON.stringify(list.map(a => a.id)))
        }
      } catch {
        setItems([])
      } finally {
        setLoading(false)
      }
    }
    fetch()
  }, [user?.email])

  const syncCurrentIndex = () => {
    const list = listRef.current
    if (!list) return
    const left = list.getBoundingClientRect().left
    let closest = 0
    let distance = Infinity
    Array.from(list.children).forEach((item, index) => {
      const itemDistance = Math.abs(item.getBoundingClientRect().left - left)
      if (itemDistance < distance) {
        closest = index
        distance = itemDistance
      }
    })
    setCurrentIndex(closest)
  }

  const goToAnnouncement = (index) => {
    const list = listRef.current
    const target = list?.children[index]
    if (!target) return
    const left = list.scrollLeft + target.getBoundingClientRect().left - list.getBoundingClientRect().left
    list.scrollTo({ left, behavior: 'smooth' })
    setCurrentIndex(index)
  }

  return (
    <div style={{ fontFamily: 'Itim, sans-serif' }}>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className={`announcement-mascot${shoutPhase ? ` is-shouting-${shoutPhase}` : ''}`}
            onClick={triggerMascotShout}
            aria-label="แตะตัวการ์ตูนประกาศ"
          >
            <span className="announcement-mascot-shadow" aria-hidden="true" />
            <span className="announcement-mascot-rig">
              <img src="/iconmegaphone-body.webp" alt="" className="announcement-mascot-layer" />
              <span className="announcement-mascot-ring" aria-hidden="true" />
              <img src="/iconmegaphone-ray1.webp" alt="" className="announcement-mascot-layer announcement-mascot-ray announcement-mascot-ray-1" />
              <img src="/iconmegaphone-ray2.webp" alt="" className="announcement-mascot-layer announcement-mascot-ray announcement-mascot-ray-2" />
              <img src="/iconmegaphone-ray3.webp" alt="" className="announcement-mascot-layer announcement-mascot-ray announcement-mascot-ray-3" />
            </span>
          </button>
          <div className="speech-bubble" style={{ padding: '5px 10px' }}>
            <img src="/textreward.png" alt="" className="img-glow" style={{ maxWidth: 170, height: 'auto', objectFit: 'contain', display: 'block' }} />
          </div>
        </div>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>กำลังโหลด...</div>
      ) : items.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📢</div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>ยังไม่มีประกาศ</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>เมื่อมีประกาศใหม่จะแสดงที่นี่</div>
        </div>
      ) : (
        <section aria-label="ประกาศ" className="announcements-section">
          {items.length > 1 && (
            <div className="announcements-navigation">
              <button type="button" className="announcements-nav-button" onClick={() => goToAnnouncement(currentIndex - 1)} disabled={currentIndex === 0} aria-label="ประกาศก่อนหน้า">‹</button>
              <div className="announcements-position" aria-live="polite">
                <span>ประกาศ {currentIndex + 1} / {items.length}</span>
                <span className="announcements-hint">ปัดซ้าย–ขวาเพื่ออ่าน</span>
              </div>
              <button type="button" className="announcements-nav-button" onClick={() => goToAnnouncement(currentIndex + 1)} disabled={currentIndex === items.length - 1} aria-label="ประกาศถัดไป">›</button>
            </div>
          )}
          <div ref={listRef} className="announcements-list" onScroll={syncCurrentIndex}>
            {items.map(a => (
              <article key={a.id} className="card announcement-card">
                <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 6 }}>{a.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10 }}>
                  {a.createdAt?.toDate?.()?.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }) ?? ''}
                </div>
                <div style={{ fontSize: 14, color: 'var(--text)', whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{a.body}</div>
                {a.pdfUrl && (
                  <div style={{ marginTop: 12 }}>
                    {/* วาดทุกหน้าเรียงจากบนลงล่าง — หน้าที่ยังไม่ถึงจอจะโหลดทีหลัง (lazy) */}
                    {Array.from({ length: pageCountOf(a) }, (_, i) => (
                      <a key={i} href={a.pdfUrl} target="_blank" rel="noreferrer" style={{ display: 'block', marginBottom: 10 }}>
                        <img
                          src={pageImageUrl(a.pdfUrl, i + 1)}
                          alt={`${a.pdfName || 'เอกสาร'} หน้า ${i + 1}`}
                          loading="lazy"
                          style={{ width: '100%', borderRadius: 12, border: '1.5px solid var(--border)', display: 'block' }}
                        />
                      </a>
                    ))}
                    <a href={a.pdfUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 8, fontSize: 13, fontWeight: 700, color: 'var(--primary-dark)' }}>
                      📄 เปิด PDF ต้นฉบับ
                    </a>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
