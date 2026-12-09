import { useEffect, useState } from 'react'
import { REGIONS, REGION_IDS } from '../lib/brain.js'
import { drive } from '../lib/drive.js'

// Text version of the brain: which regions are active and what lit them
// (e.g. the tool name). Same information as the colors, so color is never the
// only cue. Polled at ~8 Hz; not a live region, so screen readers aren't
// flooded, but readable on demand.
export default function BrainHud() {
  const [snap, setSnap] = useState({ level: {}, note: {} })
  useEffect(() => {
    const id = setInterval(() => setSnap({ level: { ...drive.brain.level }, note: { ...drive.brain.note } }), 125)
    return () => clearInterval(id)
  }, [])

  return (
    <section className="hud" aria-label="Brain activity">
      <h2 className="hud-title">Activity</h2>
      <ul>
        {REGION_IDS.map((id) => {
          const r = REGIONS[id]
          const v = snap.level[id] ?? 0
          const pct = Math.round(v * 100)
          return (
            <li key={id} className={v > 0.25 ? 'active' : ''} title={r.detail}>
              <span className="swatch" style={{ background: r.color }} aria-hidden="true" />
              <span className="name">{r.label}</span>
              <span className="bar" aria-hidden="true">
                <span style={{ width: `${pct}%`, background: r.color }} />
              </span>
              <span className="sr-only">{pct} percent</span>
              {snap.note[id] && <span className="note">{snap.note[id]}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
