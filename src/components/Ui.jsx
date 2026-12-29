import { useId, useState } from 'react'

const OPEN_KEY = 'cymface.sections'

function readOpen() {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}')
  } catch {
    return {}
  }
}

/**
 * A collapsible settings section (native <details>, so it works with keyboard
 * and screen readers as is). Remembers whether it was open, per browser.
 * `summary` is a short read-out of the current settings, shown when closed.
 */
export function Section({ id, title, summary, children }) {
  const [open, setOpen] = useState(() => readOpen()[id] ?? false)
  return (
    <details
      className="section"
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open
        setOpen(now)
        try {
          localStorage.setItem(OPEN_KEY, JSON.stringify({ ...readOpen(), [id]: now }))
        } catch {
          // storage unavailable: the section still works, it just won't remember
        }
      }}
    >
      <summary>
        <span className="section-title">{title}</span>
        {summary && !open && <span className="section-summary">{summary}</span>}
      </summary>
      <div className="section-body">{children}</div>
    </details>
  )
}

/**
 * An ⓘ button with a short explanation. Shows on hover, on keyboard focus and
 * on click or tap (a toggletip), so it isn't mouse-only like a title tooltip.
 * The text is the button's accessible description, so screen readers read it.
 * Placed against the window, so a scrolling panel can't clip it.
 */
export function Info({ label, children }) {
  const [pinned, setPinned] = useState(false)
  const [hover, setHover] = useState(false)
  const [pos, setPos] = useState(null)
  const id = useId()
  const place = (el) => {
    const r = el.getBoundingClientRect()
    const width = Math.min(260, window.innerWidth - 16)
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
    // Below the button, or above it when it sits near the bottom of the window.
    if (r.bottom + 140 > window.innerHeight) setPos({ bottom: window.innerHeight - r.top + 6, left, width })
    else setPos({ top: r.bottom + 6, left, width })
  }
  const show = pinned || hover
  return (
    <span className="info">
      <button
        type="button"
        className="info-btn"
        aria-label={label}
        aria-describedby={id}
        aria-expanded={pinned}
        onClick={(e) => {
          place(e.currentTarget)
          setPinned((o) => !o)
        }}
        onMouseEnter={(e) => {
          place(e.currentTarget)
          setHover(true)
        }}
        onMouseLeave={() => setHover(false)}
        onFocus={(e) => place(e.currentTarget)}
        onBlur={() => setPinned(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setPinned(false)
        }}
      >
        i
      </button>
      <span id={id} role="tooltip" className={`info-tip ${show && pos ? 'show' : ''}`} style={pos ?? undefined}>
        {children}
      </span>
    </span>
  )
}
