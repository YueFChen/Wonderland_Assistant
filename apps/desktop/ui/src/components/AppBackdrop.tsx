import { useTheme } from '../theme/ThemeProvider'

/**
 * Full-window application background layer.
 */
export function AppBackdrop() {
  const { settings, backgroundUrl, provider } = useTheme()
  if (provider) {
    const bg = provider.preset.background
    if (!bg) return <div aria-hidden className="app-backdrop pointer-events-none fixed inset-0 -z-10" />
    const gradient = bg.endColor
      ? `linear-gradient(${bg.angle ?? 135}deg, ${bg.color}, ${bg.endColor})`
      : undefined
    return <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" style={{ opacity: (bg.opacity ?? 100) / 100 }}>
      <div className="provider-wallpaper" data-motion={bg.motion ?? 'none'}
        style={{ backgroundColor: bg.color, backgroundImage: gradient }}>
        {bg.image && <img src={bg.image} alt="" className="h-full w-full object-cover" />}
      </div>
    </div>
  }
  const custom = settings.mode === 'custom'
  const color = custom && settings.background?.kind === 'color' ? settings.background.hex : null
  const image = custom && settings.background?.kind === 'image' ? backgroundUrl : null

  if (image) {
    return (
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10" style={{ opacity: 'var(--app-background-opacity, 1)' }}>
        <img data-app-background-image src={image} alt="" className="h-full w-full object-cover" />
      </div>
    )
  }

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10"
      style={custom ? { opacity: 'var(--app-background-opacity, 1)' } : undefined}
    >
      <div
        className="app-backdrop h-full w-full"
        style={color ? { backgroundImage: 'none', backgroundColor: color } : undefined}
      />
    </div>
  )
}
