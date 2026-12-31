import { useEffect, useState } from 'react'
import { getRedeemCountdown, nextTickDelayMs } from './redeemWindow'
import { getServerNowMs, subscribeServerOffset, syncServerClock } from './serverClock'

const MAX_WAIT_MS = 30000 // เพดานการรอ: ตื่นมาเช็คเวลาเครื่องใหม่อย่างน้อยทุก 30 วิ (กันเครื่องปรับนาฬิกา/timer ถูกชะลอ)

const readStatus = (cfg) => {
  const { open, inCountdown, remainingSec, phase } = getRedeemCountdown(cfg, getServerNowMs())
  return { open, inCountdown, remainingSec, phase }
}

const sameStatus = (a, b) =>
  a.open === b.open &&
  a.inCountdown === b.inCountdown &&
  a.remainingSec === b.remainingSec &&
  a.phase === b.phase

// สถานะล็อกเวลาเปิดแลก + นับถอยหลังเมื่อเหลือ ≤ 15 นาที (ไม่รวม master switch cfg.open) — ปุ่มเปลี่ยน "พอดีเวลา" ไม่ต้องรีเฟรช:
//  • นอกช่วง 15 นาที / ตอนเปิดอยู่: ตั้ง timer ไปที่จังหวะเข้าช่วงนับถอยหลังหรือสิ้นวัน (เพดาน 30 วิ ไม่กินแบต)
//  • ในช่วงนับถอยหลัง (≤ 15 นาที): ตั้ง timer ตรงขอบวินาที (1..1000 ms) ให้นับถอยหลังเป๊ะและเปิดพอดี ms
//  • ชดเชยเวลาเซิร์ฟเวอร์อัตโนมัติ (HEAD / อ่าน HTTP Date header) ตอน mount และเมื่อกลับมาที่หน้า (มี throttle 5 นาที)
//  • เช็คใหม่ทันทีเมื่อ cfg เปลี่ยน (แอดมินแก้เวลา) และเมื่อกลับมาที่หน้านี้ — มือถือหยุด/ชะลอ timer ตอนล็อกจอหรืออยู่พื้นหลัง
export function useRedeemStatus(cfg) {
  const [status, setStatus] = useState(() => readStatus(cfg))

  useEffect(() => {
    let timer
    const sync = () => {
      clearTimeout(timer)
      const now = getServerNowMs()
      const next = getRedeemCountdown(cfg, now)
      setStatus((prev) => {
        const snapshot = {
          open: next.open,
          inCountdown: next.inCountdown,
          remainingSec: next.remainingSec,
          phase: next.phase,
        }
        return sameStatus(prev, snapshot) ? prev : snapshot
      })
      const delay = nextTickDelayMs(cfg, now, MAX_WAIT_MS)
      // delay == null = เวลาไม่มีผลต่อสถานะอีกแล้ว (ไม่ล็อกเวลา / เลยวันที่กำหนดแล้ว) → ไม่ต้องตื่นมาเช็ค
      if (delay != null) timer = setTimeout(sync, delay)
    }
    const onWake = () => {
      sync()
      if (cfg?.enabled) syncServerClock()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') onWake() }

    sync()
    if (cfg?.enabled) syncServerClock()
    const unsubOffset = subscribeServerOffset(sync)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onWake)
    return () => {
      clearTimeout(timer)
      unsubOffset()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onWake)
    }
  }, [cfg])

  return status
}

// wrapper เดิมสำหรับผู้เรียกที่ต้องการแค่ boolean (เปิด/ปิดตามล็อกเวลา)
export function useRedeemOpen(cfg) {
  return useRedeemStatus(cfg).open
}
