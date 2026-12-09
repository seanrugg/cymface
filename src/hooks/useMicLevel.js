import { useEffect } from 'react'
import { drive } from '../lib/drive.js'

// Optional microphone level for the "listening" visuals. Opt-in only.
// Fixes from the original hook: no setState per frame, the mic track is
// stopped on cleanup (the original left the mic light on), and an unmount
// during the permission prompt no longer leaks an AudioContext.
export function useMicLevel(enabled, onError) {
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let ctx, stream, raf

    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        ctx = new AudioContext()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        ctx.createMediaStreamSource(stream).connect(analyser)
        const buf = new Float32Array(analyser.fftSize)
        const tick = () => {
          analyser.getFloatTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
          drive.micLevel = Math.min(1, Math.sqrt(sum / buf.length)) // RMS, 0..1
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (err) {
        if (!cancelled) onError?.(`Microphone unavailable: ${err.message}`)
      }
    })()

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      ctx?.close()
      drive.micLevel = 0
    }
  }, [enabled, onError])
}
