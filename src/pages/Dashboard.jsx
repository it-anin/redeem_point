import { useState, useEffect, useRef } from 'react'
import { useInRouterContext, useNavigate } from 'react-router-dom'
import { collection, getDocs, doc, onSnapshot, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import RewardCard from '../components/RewardCard'
import RewardSectionLabel from '../components/RewardSectionLabel'
import { redeemReward } from '../pointsDb'
import { useRedeemOpen } from '../useRedeemOpen'
import { isPendingRedemption } from '../utils/transactions'
import { checkFoodReceipt, preloadReceiptChecker, releaseReceiptChecker, PHASE } from '../receiptOcr'
import { CHECK, describeCheck, receiptRuleText } from '../foodReceipt'
import { PROOF_KIND, proofRequirement } from '../rewardProof'

// อัปโหลดรูปขึ้น Cloudinary (unsigned) แล้วคืน URL
async function uploadToCloudinary(file) {
  const cloud = process.env.REACT_APP_CLOUDINARY_CLOUD_NAME
  const preset = process.env.REACT_APP_CLOUDINARY_UPLOAD_PRESET
  if (!cloud || !preset) throw new Error('ยังไม่ได้ตั้งค่า Cloudinary ใน .env')
  const fd = new FormData()
  fd.append('file', file)
  fd.append('upload_preset', preset)
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: 'POST', body: fd })
  if (!res.ok) throw new Error('อัปโหลดรูปไม่สำเร็จ')
  const data = await res.json()
  return data.secure_url
}

// สีกล่องผลตรวจรูป (tone จาก describeCheck): ผ่าน = เขียว · ผ่านแบบตรวจไม่ได้ = เหลือง · ไม่ผ่าน = แดง (โทนเดียวกับแบนเนอร์ error ด้านล่าง)
const CHECK_TONE_STYLE = {
  checking: { background: 'var(--bg)', color: 'var(--text)' },
  ok: { background: '#D1FAE5', color: '#065F46' },
  warn: { background: '#FEF3C7', color: '#92400E' },
  block: { background: '#FEE2E2', color: '#991B1B' },
}

// ค่า default ถ้ายังโหลด settings/redeem ไม่เสร็จ (admin ตั้งค่าได้ในหน้าจัดการรางวัล)
// dateY/dateM/dateD = 0 → ไม่จำกัดวัน (ทุกวัน); ถ้ากำหนด → เปิดเฉพาะวันนั้น
const DEFAULT_REDEEM_CFG = { open: true, enabled: true, hour: 15, minute: 0, dateY: 0, dateM: 0, dateD: 0 }

const pad2 = (n) => String(n ?? 0).padStart(2, '0')
const fmtTime = (cfg) => `${pad2(cfg?.hour)}:${pad2(cfg?.minute)}`
// ป้ายบนปุ่ม: ถ้ามีวันเจาะจง โชว์ "DD/MM HH:MM" ไม่งั้นโชว์แค่เวลา
const fmtWhen = (cfg) => cfg?.dateY ? `${pad2(cfg.dateD)}/${pad2(cfg.dateM)} ${fmtTime(cfg)}` : fmtTime(cfg)

// ปุ่ม "ดูประวัติการแลก" ที่ใช้ useNavigate เมื่ออยู่ใน BrowserRouter และ fallback ปลอดภัยเมื่อ render เดี่ยวในเทสต์
function RouterHistoryButton({ onBeforeNavigate }) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="btn-primary"
      style={{ flex: 1, padding: '10px 8px', background: 'var(--surface)', color: 'var(--primary-dark)' }}
      onClick={() => {
        onBeforeNavigate()
        const previewEmployee = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'employee'
        navigate(previewEmployee ? '/history?preview=employee' : '/history')
      }}
    >
      ดูประวัติการแลก
    </button>
  )
}

function SafeHistoryButton({ onBeforeNavigate }) {
  const inRouter = typeof useInRouterContext === 'function' ? useInRouterContext() : false
  if (inRouter) return <RouterHistoryButton onBeforeNavigate={onBeforeNavigate} />
  return (
    <button
      type="button"
      className="btn-primary"
      style={{ flex: 1, padding: '10px 8px', background: 'var(--surface)', color: 'var(--primary-dark)' }}
      onClick={() => {
        onBeforeNavigate()
        const previewEmployee = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'employee'
        window.location.assign(previewEmployee ? '/history?preview=employee' : '/history')
      }}
    >
      ดูประวัติการแลก
    </button>
  )
}

export default function Dashboard() {
  const { profile, user, patchProfile } = useAuth()
  const submittingRef = useRef(false)
  const [rewards, setRewards] = useState([])
  const [loadingRewards, setLoadingRewards] = useState(true)
  const [pendingRewardIds, setPendingRewardIds] = useState(() => new Set())
  const [redeeming, setRedeeming] = useState(null) // reward being confirmed
  const [redeemClosing, setRedeemClosing] = useState(false)
  const [proofFile, setProofFile] = useState(null) // รูปหลักฐานแนบ
  const [proofPreview, setProofPreview] = useState(null) // object URL ของรูปที่เลือก (สร้างครั้งเดียวต่อรูป — ดู effect ด้านล่าง)
  const [proofCheck, setProofCheck] = useState(null) // ผลตรวจใบเสร็จ: null = ยังไม่ได้ตรวจ | { checking: true, phase } | { result }
  const checkSeq = useRef(0) // เลขรอบของการตรวจ: ผลที่กลับมาช้ากว่ารอบล่าสุด (เลือกรูปใหม่/ปิดกล่องไปแล้ว) ถูกทิ้ง
  const [uploading, setUploading] = useState(false)
  const [redeemSuccess, setRedeemSuccess] = useState(null) // popup แจ้งเตือนเมื่อแลกรางวัลสำเร็จ
  const [redeemSuccessClosing, setRedeemSuccessClosing] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [pointsModal, setPointsModal] = useState(false)
  const [pointsClosing, setPointsClosing] = useState(false)
  const [notEnough, setNotEnough] = useState(false) // popup เมื่อแต้มไม่พอ
  const [notEnoughClosing, setNotEnoughClosing] = useState(false)
  const [soldOut, setSoldOut] = useState(false) // popup เมื่อของหมด (มีคนตัดหน้า)
  const [soldOutClosing, setSoldOutClosing] = useState(false)
  const [received, setReceived] = useState([]) // แต้มที่ได้รับเดือนนี้ (HR เพิ่มให้)
  const [approvedModal, setApprovedModal] = useState(false)
  const [approvedList, setApprovedList] = useState([]) // รางวัลที่เพิ่งได้รับการอนุมัติ
  // เวลาเปิดแลก (อ่านจาก settings/redeem ที่ admin ตั้ง) + สถานะเปิด/ปิดตอนนี้
  const [redeemCfg, setRedeemCfg] = useState(DEFAULT_REDEEM_CFG)
  const redeemOpen = useRedeemOpen(redeemCfg) // ล็อกเวลา: ปุ่มเปลี่ยนพอดีเวลาเอง (master switch อ่านจาก redeemCfg.open แยกต่างหาก)

  useEffect(() => {
    fetchRewards()
    loadMyTransactions({ notifyApproved: true })
  }, [])

  // ฟัง settings/redeem แบบ realtime — แอดมินแก้เวลา/กด "เปิด-ปิดการแลกทันที" แล้วปุ่มบนมือถือที่เปิดค้างอยู่เปลี่ยนตามเอง ไม่ต้องรีเฟรช
  // (เดิม getDoc ครั้งเดียวตอนเปิดหน้า; ตอนนี้อ่าน 1 ครั้งตอนเปิด + 1 ครั้งต่อทุกครั้งที่แอดมินบันทึก)
  useEffect(() => {
    return onSnapshot(
      doc(db, 'settings', 'redeem'),
      (snap) => setRedeemCfg({ ...DEFAULT_REDEEM_CFG, ...snap.data() }), // เอกสารไม่มี → data() = undefined → ใช้ค่า default
      () => { /* อ่านไม่ได้ชั่วคราว (เน็ตหลุด/โควตา) → คงค่าเดิมไว้ */ }
    )
  }, [])

  // แต้มเปลี่ยน (admin เพิ่ม/หัก หรือเราแลกเอง — profile อัปเดตสดจาก AuthContext) → โหลดรายการของเราใหม่
  // ให้ popup "แต้มที่ได้รับเดือนนี้" และสถานะรางวัลที่รออนุมัติตรงกับข้อมูลจริง (รอบแรกตอนเปิดหน้าโหลดไปแล้วด้านบน จึงข้าม)
  const lastPoints = useRef(profile?.points)
  useEffect(() => {
    if (lastPoints.current === profile?.points) return
    lastPoints.current = profile?.points
    loadMyTransactions({ notifyApproved: false })
  }, [profile?.points])

  // ── ด่านตรวจใบเสร็จ (เฉพาะรางวัลที่แอดมินตั้ง "ชนิดหลักฐาน = ใบเสร็จค่าอาหาร" — ดู rewardProof.js / foodReceipt.js / receiptOcr.js) ──
  // ตรวจในมือถือของพนักงานเอง (OCR) ทันทีที่เลือกรูป — ตรวจก่อนอัปโหลด และอัปโหลดรูปต้นฉบับ (ไม่ใช่รูปที่ย่อ); ไม่เก็บผลตรวจลง Firestore
  const proofReq = proofRequirement(redeeming) // redeeming = null → required: false
  const foodCheck = proofReq.required && proofReq.kind === PROOF_KIND.FOOD_RECEIPT
  const checking = !!proofCheck?.checking
  const checkResult = proofCheck?.result ?? null
  const verdict = checkResult ? describeCheck(checkResult) : null
  const verdictView = verdict ?? describeCheck(null) // ไม่มีผลค้างอยู่ (ไม่ควรเกิด) → "ยังไม่ได้ตรวจรูป" + ปุ่มตรวจอีกครั้ง ไม่ปล่อยให้กล่องว่าง
  // เลือกรูปแล้วแต่ยังไม่ผ่าน (กำลังตรวจ / ไม่ผ่าน / โหลดตัวตรวจพลาด) = กดยืนยันไม่ได้ · ยังไม่ได้เลือกรูป = กดได้ เพื่อให้ขึ้นข้อความ "กรุณาแนบรูปหลักฐาน"
  const proofBlocked = foodCheck && !!proofFile && !(verdict && verdict.pass)
  // ปุ่ม "ตรวจอีกครั้ง": โหลดตัวตรวจไม่สำเร็จ (รูปเดิม เลือกซ้ำไม่ได้เพราะ input ไม่ยิง change ถ้าไฟล์เดิม) หรือไม่มีผลค้างอยู่ (กันติดสถานะว่าง)
  // (ใช้ในกล่องผลตรวจเท่านั้น ซึ่งโชว์เมื่อเป็นรางวัลใบเสร็จ + เลือกรูปแล้ว + ไม่ได้กำลังตรวจ)
  const canRetryCheck = !checkResult || checkResult.status === CHECK.LOAD_FAILED

  // เปิดกล่องยืนยันของรางวัลที่ต้องตรวจใบเสร็จ → เริ่มโหลดตัวตรวจรอไว้ (ตอนเลือกรูปจะพร้อมใช้) · ปิดกล่อง → ยกเลิกงานที่ค้าง + คืนหน่วยความจำ
  const foodRewardId = foodCheck ? redeeming.id : null
  useEffect(() => {
    if (!foodRewardId) return undefined
    preloadReceiptChecker()
    return () => {
      checkSeq.current += 1 // ชั้นป้องกันที่สอง (clearProof ก็ทำ): ผลของรอบที่ค้างอยู่ต้องถูกทิ้ง ไม่ว่ากล่องจะถูกปิดด้วยทางไหน
      releaseReceiptChecker()
    }
  }, [foodRewardId])

  // รูปตัวอย่าง: สร้าง object URL ครั้งเดียวต่อรูปที่เลือก แล้วคืนเมื่อเปลี่ยนรูป/ปิดกล่อง
  // (เดิมเรียก URL.createObjectURL ใน JSX ทุกครั้งที่ render — รั่วทีละรูป และรูปกะพริบเมื่อ re-render; ตอนนี้ re-render ถี่ขึ้นตามสถานะการตรวจ)
  useEffect(() => {
    if (!proofFile || typeof URL.createObjectURL !== 'function') {
      setProofPreview(null)
      return undefined
    }
    const url = URL.createObjectURL(proofFile)
    setProofPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [proofFile])

  // ดึงรายการของพนักงานคนนี้ "ครั้งเดียว" แล้วใช้ทำทั้ง 1) ล็อกรางวัลที่รออนุมัติ 2) popup "แต้มที่ได้รับเดือนนี้" 3) popup "อนุมัติแล้ว!"
  // (เดิมยิงคิวรีเดียวกันสองรอบทุกครั้งที่เปิดหน้าหลัก — กินโควตาอ่านฟรีรายวันของ Firestore เป็นสองเท่า)
  const loadMyTransactions = async ({ notifyApproved }) => {
    const snap = await getDocs(query(collection(db, 'transactions'), where('employeeId', '==', user.email)))
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }))

    setPendingRewardIds(new Set(rows.filter(isPendingRedemption).map(t => t.rewardId)))

    // แต้มที่ HR เพิ่มให้ในเดือนนี้ (pointsUsed < 0 = ได้รับ) — ไม่รวมแถวที่นำเข้าจากระบบเก่า (imported: ยอดยกมา ไม่ใช่แต้มที่เพิ่งได้รับ)
    const now = new Date()
    const toDate = (t) => t.createdAt?.toDate?.() ?? (t.createdAt instanceof Date ? t.createdAt : null)
    setReceived(rows
      .filter(t => {
        const dt = toDate(t)
        return dt && dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth() && (t.pointsUsed ?? 0) < 0 && !t.imported
      })
      .map(t => ({ id: t.id, date: toDate(t), points: -(t.pointsUsed ?? 0), note: t.rewardName }))
      .sort((a, b) => b.date - a.date))

    // แจ้งเตือนรางวัลที่ admin อนุมัติแล้ว (ที่ยังไม่เคยแจ้ง) — จำด้วย localStorage; เช็คเฉพาะตอนเปิดหน้า
    if (!notifyApproved) return
    const approved = rows.filter(t => t.rewardId && t.approval === 'อนุมัติแล้ว')
    const key = `approvedSeen_${user.email}`
    let seen = []
    try { seen = JSON.parse(localStorage.getItem(key) || '[]') } catch { seen = [] }
    const fresh = approved.filter(t => !seen.includes(t.id))
    if (fresh.length > 0) {
      setApprovedList(fresh)
      setApprovedModal(true)
      const all = Array.from(new Set([...seen, ...approved.map(t => t.id)]))
      localStorage.setItem(key, JSON.stringify(all))
    }
  }

  const fetchRewards = async () => {
    const snap = await getDocs(collection(db, 'rewards'))
    setRewards(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    setLoadingRewards(false)
  }

  // ปิด popup แต้มไม่พอ พร้อมอนิเมชัน slide up out
  const closeNotEnough = () => {
    setNotEnoughClosing(true)
    setTimeout(() => { setNotEnough(false); setNotEnoughClosing(false) }, 280)
  }

  // ปิด popup ของหมด (มีคนตัดหน้า) พร้อมอนิเมชัน slide up out
  const closeSoldOut = () => {
    setSoldOutClosing(true)
    setTimeout(() => { setSoldOut(false); setSoldOutClosing(false) }, 280)
  }

  // ปิด popup แลกรางวัลสำเร็จ พร้อมอนิเมชัน slide up out
  const closeRedeemSuccess = () => {
    setRedeemSuccessClosing(true)
    setTimeout(() => { setRedeemSuccess(null); setRedeemSuccessClosing(false) }, 280)
  }

  // ล้างรูปหลักฐาน + ผลตรวจ (และทิ้งผลตรวจที่ยังค้างอยู่) — เรียกทุกทางที่กล่องยืนยันปิด และตอนเปิดกล่องใหม่ (เริ่มจากกล่องสะอาดเสมอ)
  // หมายเหตุ: ผลตรวจที่มาช้าแล้วตกลงในสถานะตอนไม่มีรูป ไม่เคยโผล่บนจอ (กล่องผลตรวจแสดงเฉพาะตอนมีรูป และการเลือกรูปทุกครั้งเริ่มรอบใหม่)
  // → การ +1 เลขรอบและการรีเซ็ตผลตรวจตรงนี้ (กับใน pickProof) เป็นชั้นป้องกันซ้อน: ลบออกแล้วจอไม่เพี้ยนและเทสต์ไม่ล้ม — เก็บไว้กันพังเมื่อแก้หน้าจอภายหลัง
  const clearProof = () => {
    checkSeq.current += 1
    setProofFile(null)
    setProofCheck(null)
  }

  // ตรวจรูป: ผลที่กลับมาช้ากว่ารอบล่าสุด (เลือกรูปใหม่/ปิดกล่องไปแล้ว) ถูกทิ้ง
  const runCheck = async (file) => {
    const seq = ++checkSeq.current
    setProofCheck({ checking: true, phase: null })
    let result
    try {
      result = await checkFoodReceipt(file, {
        minAmount: proofReq.minAmount,
        onPhase: (phase) => { if (checkSeq.current === seq) setProofCheck({ checking: true, phase }) },
      })
    } catch (e) {
      // ตัวตรวจดักทุกอย่างในตัวเอง ไม่ควรโยนออกมา — ถ้าหลุดมา ถือว่าตรวจไม่ได้ (ปล่อยผ่าน ไม่บล็อกพนักงานเพราะบั๊กของเรา)
      result = { status: CHECK.SKIPPED, amount: null, label: null, reason: 'error', error: String(e?.message || e), minAmount: proofReq.minAmount }
    }
    if (checkSeq.current !== seq) return
    setProofCheck({ result }) // result = null (ตัวตรวจยกเลิกทั้งที่ยังเป็นรูปปัจจุบัน — ไม่ควรเกิด) → กล่องขึ้น "ยังไม่ได้ตรวจรูป" + ปุ่มตรวจอีกครั้ง
  }

  // เลือก/เปลี่ยน/ยกเลิกรูปหลักฐาน
  const pickProof = (file) => {
    checkSeq.current += 1
    setErrMsg('')
    setProofFile(file)
    setProofCheck(null)
    if (file && foodCheck) runCheck(file)
  }

  // ปิดกล่องยืนยันการแลกพร้อมอนิเมชัน slide up out
  const closeRedeem = () => {
    if (submittingRef.current) return
    setRedeemClosing(true)
    setTimeout(() => { setRedeeming(null); clearProof(); setErrMsg(''); setRedeemClosing(false) }, 280)
  }

  // ปิด popup แต้มพร้อมอนิเมชัน jelly out
  const closePointsModal = () => {
    setPointsClosing(true)
    setTimeout(() => { setPointsModal(false); setPointsClosing(false) }, 480)
  }

  const handleRedeem = async (reward) => {
    setErrMsg('')
    if (pendingRewardIds.has(reward.id)) return
    if (redeemCfg.open === false || !redeemOpen) return // admin ปิดการแลก หรือยังไม่ถึงเวลา
    if ((profile?.points ?? 0) < reward.pointCost) {
      setErrMsg(`แต้มไม่พอ! ต้องการ ${reward.pointCost} แต้ม (มี ${profile.points})`)
      return
    }
    clearProof()
    setRedeeming(reward)
  }

  const confirmRedeem = async () => {
    if (submittingRef.current || !redeeming) return
    const reward = redeeming
    if (reward.requireProof && !proofFile) {
      setErrMsg('กรุณาแนบรูปหลักฐานก่อนยืนยัน')
      return
    }
    submittingRef.current = true
    setUploading(true)
    setErrMsg('')
    try {
      // ตรวจกับ Firestore ซ้ำอีกรอบก่อนทำรายการ (กันเปิด 2 แท็บ/2 เครื่องกดซ้ำ)
      const myTxSnap = await getDocs(query(collection(db, 'transactions'), where('employeeId', '==', user.email)))
      const alreadyPending = myTxSnap.docs.some(d => {
        const data = d.data()
        return data.rewardId === reward.id && isPendingRedemption(data)
      })
      if (alreadyPending) {
        setPendingRewardIds(prev => {
          const next = new Set(prev)
          next.add(reward.id)
          return next
        })
        throw new Error('คุณมีรายการแลกรางวัลนี้รออนุมัติอยู่แล้ว กรุณารอ HR อนุมัติก่อน')
      }

      // อัปโหลดรูปหลักฐานก่อน (ถ้ารางวัลกำหนดให้แนบ)
      let proofUrl = null
      if (reward.requireProof && proofFile) {
        proofUrl = await uploadToCloudinary(proofFile)
      }

      // หัก "แต้ม + สต็อก + สร้างประวัติ" ใน transaction เดียว (atomic) — ดู pointsDb.js
      // ราคาที่หักใช้ค่าล่าสุดในฐานข้อมูล: ถ้าแอดมินเพิ่งแก้ราคาระหว่างที่หน้านี้เปิดค้าง จะไม่หัก (error.code = 'PRICE_CHANGED')
      const { newPoints } = await redeemReward(db, { email: user.email, name: profile.name, reward, proofUrl })

      // อัปเดตแต้มและล็อกการ์ดรางวัลนี้เป็น "รออนุมัติอยู่" ทันที ไม่ต้อง refresh
      patchProfile({ points: newPoints })
      setPendingRewardIds(prev => {
        const next = new Set(prev)
        next.add(reward.id)
        return next
      })

      setRedeeming(null)
      clearProof()
      setRedeemSuccess({
        rewardName: reward.name,
        pointsUsed: reward.pointCost,
        remainingPoints: newPoints,
      })
      fetchRewards()
    } catch (e) {
      if (e.message === 'ของหมดแล้ว') {
        // มีคนแลกตัดหน้าไปก่อน → ปิดกล่องยืนยัน แล้วเด้ง popup "ไม่ทันจ้า!"
        setRedeeming(null)
        clearProof()
        setErrMsg('')
        setSoldOut(true)
        fetchRewards() // รีเฟรชสต็อกให้ปุ่มกลายเป็น "หมดแล้ว"
      } else if (e.code === 'PRICE_CHANGED') {
        // แอดมินเพิ่งแก้ราคา → ปิดกล่องยืนยัน แจ้งที่หน้าหลัก แล้วโหลดรางวัลใหม่ให้เห็นราคาล่าสุดก่อนกดแลกอีกครั้ง
        setRedeeming(null)
        clearProof()
        setErrMsg(e.message)
        fetchRewards()
      } else {
        setErrMsg(e.message)
      }
    } finally {
      submittingRef.current = false
      setUploading(false)
    }
  }

  const specialRewards = rewards.filter(r => r.type === 'special')
  const normalRewards  = rewards.filter(r => r.type !== 'special')

  const renderCard = (r) => {
    const isPending = pendingRewardIds.has(r.id)
    const outOfStock = !r.unlimited && r.stock === 0
    const canAfford = (profile?.points ?? 0) >= r.pointCost
    const masterClosed = redeemCfg.open === false
    const blocked = masterClosed || !redeemOpen
    // รางวัลที่มีรายการรออนุมัติค้างอยู่จะล็อกปุ่มไม่ให้กดซ้ำ; ของหมดและแต้มไม่พอยังกดเพื่อเปิด popup เดิมได้
    const disabled = isPending || (blocked && !outOfStock)
    const state = isPending ? 'pending' : outOfStock ? 'soldout' : masterClosed ? 'paused' : !redeemOpen ? 'scheduled' : !canAfford ? 'insufficient' : 'ready'
    const buttonLabel = isPending ? 'รออนุมัติอยู่' : outOfStock ? 'หมดแล้ว' : masterClosed ? 'งดแลกชั่วคราว' : !redeemOpen ? `เปิดแลก ${fmtWhen(redeemCfg)} น.` : !canAfford ? 'แต้มไม่พอ!' : 'แลกเลย!'

    return (
      <RewardCard
        key={r.id}
        reward={r}
        state={state}
        disabled={disabled}
        buttonLabel={buttonLabel}
        onRedeem={() => {
          if (isPending) return
          if (outOfStock) { setSoldOut(true); return }
          if (blocked) return
          if (!canAfford) { setNotEnough(true); return }
          handleRedeem(r)
        }}
      />
    )
  }

  return (
    <>
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <picture style={{ width: 130, height: 130, flexShrink: 0 }}>
              <source srcSet="/dashboard-mascot.webp" type="image/webp" />
              <img src="/dashboard-mascot.png" alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            </picture>
            <div className="speech-bubble">
              <img src="/testtext.png" alt="" className="img-glow" style={{ maxWidth: 130, height: 'auto', objectFit: 'contain', display: 'block' }} />
            </div>
          </div>
        </div>
        <div
          className="neon-glow"
          onClick={() => setPointsModal(true)}
          style={{ position: 'relative', width: '100%', cursor: 'pointer', borderRadius: 40 }}
        >
          {/* พื้นชิปเป็นรูป — วาง pointchip.png ใน public/ */}
          <img src="/pointchip.png" alt="แต้มคงเหลือทั้งหมด" style={{ width: '100%', height: 'auto', display: 'block', borderRadius: 40 }} />
          {/* ตัวเลขแต้มซ้อนบนรูป — ปรับ right / top ให้ตรงช่องในรูป */}
          <div style={{ position: 'absolute', right: '17%', top: '58%', transform: 'translateY(-50%)', fontSize: 22, fontWeight: 700, color: 'var(--primary-dark)', lineHeight: 1.1 }}>
            {profile?.points?.toLocaleString() ?? 0}
          </div>
        </div>
      </div>

      {/* Messages */}
      {errMsg && !redeeming && (
        <div style={{ background: '#FEE2E2', color: '#991B1B', padding: '12px 18px', borderRadius: 'var(--radius-sm)', marginBottom: 20, fontWeight: 700 }}>
          ⚠️ {errMsg}
        </div>
      )}

      {/* Rewards */}
      {loadingRewards ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>กำลังโหลด...</div>
      ) : (
        <>
          {specialRewards.length > 0 && (
            <div style={{ marginBottom: 24 }}>
              <RewardSectionLabel type="special" />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                {specialRewards.map(renderCard)}
              </div>
            </div>
          )}

          <div>
            <RewardSectionLabel type="normal" />
            {normalRewards.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>ยังไม่มีรางวัล</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                {normalRewards.map(renderCard)}
              </div>
            )}
          </div>
        </>
      )}

      {/* แจ้งเตือนเมื่อกดแลกรางวัลสำเร็จ */}
      {redeemSuccess && (
        <div
          className={`modal-overlay ${redeemSuccessClosing ? 'overlay-out' : ''}`}
          style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}
          onClick={closeRedeemSuccess}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="แลกรางวัลสำเร็จ"
            className={`card ${redeemSuccessClosing ? 'modal-slideup-out' : 'modal-slideup'}`}
            style={{ maxWidth: 340, width: '100%', textAlign: 'center', padding: 26 }}
            onClick={e => e.stopPropagation()}
          >
            <img src="/iconcheck.png" alt="" style={{ width: 112, height: 112, objectFit: 'contain', display: 'block', margin: '0 auto 8px' }} />
            <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--primary-dark)', marginBottom: 4 }}>แลกรางวัลสำเร็จ! 🎉</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
              {`แลก "${redeemSuccess.rewardName}" สำเร็จ! ส่งคำขอแล้ว รอ HR อนุมัติ`}
            </div>

            <div style={{ background: 'var(--bg)', border: '1.5px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: '12px 14px', marginBottom: 18, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--text-muted)' }}>ของรางวัล</span>
                <span style={{ fontWeight: 700, textAlign: 'right' }}>🎁 {redeemSuccess.rewardName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--text-muted)' }}>แต้มที่ใช้</span>
                <span style={{ fontWeight: 700, color: '#991B1B' }}>-{redeemSuccess.pointsUsed?.toLocaleString()} แต้ม</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                <span style={{ color: 'var(--text-muted)' }}>แต้มคงเหลือ</span>
                <span style={{ fontWeight: 700, color: 'var(--primary-dark)' }}>⭐ {redeemSuccess.remainingPoints?.toLocaleString()} แต้ม</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <SafeHistoryButton onBeforeNavigate={() => { setRedeemSuccess(null); setRedeemSuccessClosing(false) }} />
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1, padding: '10px 8px' }}
                onClick={closeRedeemSuccess}
              >
                ตกลง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* แจ้งเตือนรางวัลที่อนุมัติแล้ว */}
      {approvedModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }} onClick={() => setApprovedModal(false)}>
          <div className="card" style={{ maxWidth: 340, width: '100%', textAlign: 'center', padding: 28 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>🎉</div>
            <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>อนุมัติแล้ว!</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>รางวัลของคุณได้รับการอนุมัติแล้ว มารับได้เลย</div>
            <div style={{ textAlign: 'left', marginBottom: 20 }}>
              {approvedList.map(t => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                  <span>🎁</span>
                  <span style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{t.rewardName}</span>
                  <span className="badge badge-success">อนุมัติแล้ว</span>
                </div>
              ))}
            </div>
            <button className="btn-primary" style={{ width: '100%', padding: '11px' }} onClick={() => setApprovedModal(false)}>รับทราบ 🎁</button>
          </div>
        </div>
      )}

      {/* แต้มไม่พอ modal */}
      {notEnough && (
        <div className={`modal-overlay ${notEnoughClosing ? 'overlay-out' : ''}`} style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }} onClick={closeNotEnough}>
          <div className={`card ${notEnoughClosing ? 'modal-slideup-out' : 'modal-slideup'}`} style={{ maxWidth: 320, width: '100%', textAlign: 'center', padding: 28 }} onClick={e => e.stopPropagation()}>
            <img src="/iconcry.png" alt="" style={{ width: 150, height: 150, objectFit: 'contain', display: 'block', margin: '0 auto 12px' }} />
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 25 }}>แต้มไม่พอ!</div>
            <button className="btn-primary" style={{ width: '100%', padding: '11px' }} onClick={closeNotEnough}>ไปทำงานก่อน</button>
          </div>
        </div>
      )}

      {/* ของหมด (มีคนตัดหน้า) modal */}
      {soldOut && (
        <div className={`modal-overlay ${soldOutClosing ? 'overlay-out' : ''}`} style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }} onClick={closeSoldOut}>
          <div className={`card ${soldOutClosing ? 'modal-slideup-out' : 'modal-slideup'}`} style={{ maxWidth: 320, width: '100%', textAlign: 'center', padding: 28 }} onClick={e => e.stopPropagation()}>
            <img src="/iconlol.png" alt="" style={{ width: 150, height: 150, objectFit: 'contain', display: 'block', margin: '0 auto 12px' }} />
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 25 }}>ไม่ทันจ้า! มีคนตัดหน้า</div>
            <button className="btn-primary" style={{ width: '100%', padding: '11px' }} onClick={closeSoldOut}>รอรอบหน้า</button>
          </div>
        </div>
      )}

      {/* Points-received modal */}
      {pointsModal && (
        <div className={`modal-overlay ${pointsClosing ? 'overlay-out' : ''}`} style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }} onClick={closePointsModal}>
          <div className={`card ${pointsClosing ? 'modal-jelly-out' : 'modal-jelly'}`} style={{ maxWidth: 380, width: '100%', padding: 24, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>⭐ แต้มที่ได้รับเดือนนี้</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
              รวม {received.reduce((s, r) => s + r.points, 0).toLocaleString()} แต้ม · {received.length} รายการ
            </div>

            <div style={{ overflowY: 'auto', flex: 1 }}>
              {received.length === 0 ? (
                <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>เดือนนี้ยังไม่ได้รับแต้ม</div>
              ) : received.map(r => (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
                  <div className="hist-icon">⭐</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{(r.note && r.note !== 'ปรับแต้มโดย Admin' && r.note !== 'เพิ่มแต้มโดย Admin') ? r.note : 'ได้รับแต้ม'}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {r.date?.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}
                    </div>
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--success)', flexShrink: 0 }}>+{r.points.toLocaleString()}</div>
                </div>
              ))}
            </div>

            <button className="btn-primary" style={{ width: '100%', marginTop: 16, padding: '11px' }} onClick={closePointsModal}>ปิด</button>
          </div>
        </div>
      )}

      {/* Confirm modal */}
      {redeeming && (
        <div className={`modal-overlay ${redeemClosing ? 'overlay-out' : ''}`} style={{ position: 'fixed', inset: 0, background: 'rgba(46,31,14,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div className={`card ${redeemClosing ? 'modal-slideup-out' : 'modal-slideup'}`} style={{ maxWidth: 360, width: '100%', textAlign: 'center', padding: 28 }}>
            <div style={{ marginBottom: 12 }}><img src="/star-profile.png" alt="" style={{ width: 56, height: 56, objectFit: 'contain' }} /></div>
            <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>ยืนยันการแลก?</div>
            <div style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 4 }}>{redeeming.name}</div>
            <div className="cost-pill" style={{ marginBottom: 16 }}>⭐ {redeeming.pointCost?.toLocaleString()} แต้ม</div>

            {redeeming.requireProof && (
              <div style={{ textAlign: 'left', marginBottom: 16 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>
                  {foodCheck ? '📎 แนบใบเสร็จ สลิป หรือแคปออเดอร์ *' : '📎 แนบรูปหลักฐาน (เช่น ใบเสร็จ) *'}
                </label>
                {foodCheck && (
                  // กติกาบอกก่อนถ่ายรูป ไม่ใช่มารู้ตอนโดนบล็อก
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8, lineHeight: 1.5 }}>{receiptRuleText(proofReq.minAmount)}</div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => pickProof(e.target.files[0] || null)}
                  style={{ fontSize: 13, width: '100%' }}
                />
                {proofFile && proofPreview && (
                  <img src={proofPreview} alt="หลักฐาน" style={{ marginTop: 10, width: '100%', maxHeight: 160, objectFit: 'cover', borderRadius: 12, border: '1.5px solid var(--border)' }} />
                )}
                {foodCheck && proofFile && (
                  <div role="status" aria-live="polite" style={{ marginTop: 10, padding: '8px 12px', borderRadius: 'var(--radius-sm)', fontSize: 13, ...CHECK_TONE_STYLE[checking ? 'checking' : verdictView.tone] }}>
                    {checking ? (
                      <>
                        <div style={{ fontWeight: 800 }}><span className="spinner" aria-hidden="true" /> กำลังตรวจรูป…</div>
                        {proofCheck.phase === PHASE.LOADING && <div style={{ marginTop: 4, fontWeight: 600 }}>กำลังโหลดตัวตรวจรูป (ครั้งแรกอาจใช้เวลาสักครู่)</div>}
                        {proofCheck.phase === PHASE.READING && <div style={{ marginTop: 4, fontWeight: 600 }}>กำลังอ่านตัวหนังสือในรูป</div>}
                      </>
                    ) : (
                      <>
                        <div style={{ fontWeight: 800 }}>{verdictView.title}</div>
                        {verdictView.detail && <div style={{ marginTop: 4, fontWeight: 600 }}>{verdictView.detail}</div>}
                        {canRetryCheck && (
                          <button type="button" className="btn-primary" style={{ marginTop: 8, padding: '6px 14px', fontSize: 13 }} onClick={() => runCheck(proofFile)}>ตรวจอีกครั้ง</button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {errMsg && (
              <div style={{ background: '#FEE2E2', color: '#991B1B', padding: '8px 12px', borderRadius: 'var(--radius-sm)', fontSize: 13, marginBottom: 14, fontWeight: 600 }}>⚠️ {errMsg}</div>
            )}

            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn-danger" style={{ flex: 1 }} onClick={closeRedeem} disabled={uploading}>ยกเลิก</button>
              <button className="btn-primary" style={{ flex: 1, padding: '10px' }} onClick={confirmRedeem} disabled={uploading || proofBlocked}>
                {uploading ? (redeeming.requireProof ? 'กำลังอัปโหลด...' : 'กำลังแลก...') : 'ยืนยัน'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
