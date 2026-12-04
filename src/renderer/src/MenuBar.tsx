import { useEffect, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  shortcut?: string
  disabled?: boolean
  /** Set on items that toggle something. */
  checked?: boolean
  onSelect?: () => void
}

export interface Menu {
  label: string
  items: MenuItem[]
}

export function MenuBar({ menus }: { menus: Menu[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const bar = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) setOpen(null)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(null)
    const onBlur = () => setOpen(null)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
    }
  }, [open])

  return (
    <nav className="menubar" ref={bar}>
      {menus.map((menu) => (
        <div className="menu" key={menu.label}>
          <button
            aria-haspopup="menu"
            aria-expanded={open === menu.label}
            onClick={() => setOpen(open === menu.label ? null : menu.label)}
            onPointerEnter={() => open && setOpen(menu.label)}
          >
            {menu.label}
          </button>
          {open === menu.label && (
            <div className="menu-items" role="menu">
              {menu.items.map((item) => (
                <button
                  key={item.label}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={item.checked}
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(null)
                    item.onSelect?.()
                  }}
                >
                  <span className="check">{item.checked ? '✔' : ''}</span>
                  <span className="label">{item.label}</span>
                  <kbd>{item.shortcut}</kbd>
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  )
}
