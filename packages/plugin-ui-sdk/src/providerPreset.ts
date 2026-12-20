import { HOST_THEME_VARIABLES } from './theme.ts'
import type { ThemePreset } from './index.ts'

const colors = new Set<string>([...HOST_THEME_VARIABLES, '--app-glow-1', '--app-glow-2', '--app-glow-3'])
const hex = /^#(?:[\da-f]{6}|[\da-f]{8})$/i
const shadow = /^(-?\d{1,2})px (-?\d{1,2})px (\d{1,2})px (#[\da-f]{6}(?:[\da-f]{2})?)$/i
const unit = /^(?:0|1|0?\.\d{1,3}|1\.0{1,3})$/
const maxImageLength = 2 * 1024 * 1024

function fields(input: unknown, allowed?: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(input)) ||
    (allowed && Object.keys(input).some(key => !allowed.includes(key)))) {
    throw new Error('主题格式无效或包含不支持的字段。')
  }
  return input as Record<string, unknown>
}

function color(value: string) {
  if (hex.test(value) || value === 'transparent') return true
  const match = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([\d.]+)\s*\)$/.exec(value)
  return Boolean(match && match.slice(1, 4).every(part => Number(part) <= 255) && unit.test(match[4]))
}

function validValue(key: string, value: string) {
  if (value.length > 128 || value.trim() !== value) return false
  const pixels = /^(\d{1,2})px$/.exec(value)
  switch (key) {
    case '--app-ink-rgb':
    case '--app-surface-rgb':
      return /^\d{1,3} \d{1,3} \d{1,3}$/.test(value) && value.split(' ').every(n => Number(n) <= 255)
    case '--app-sidebar-shadow':
    case '--app-panel-shadow':
    case '--app-dialog-shadow':
      return value === 'none' || shadow.test(value)
    case '--app-font-family':
      return /^[\p{L}][\p{L}\p{N} -]{0,62}$/u.test(value) && !/^(?:revert|revert-layer|initial|inherit|unset)$/i.test(value)
    case '--app-font-size':
      return pixels && Number(pixels[1]) >= 12 && Number(pixels[1]) <= 20
    case '--app-blur':
    case '--app-radius-panel':
    case '--app-radius-dialog':
    case '--app-radius-control':
      return pixels && Number(pixels[1]) <= 32
    case '--app-focus-width':
      return pixels && Number(pixels[1]) >= 1 && Number(pixels[1]) <= 5
    case '--app-focus-offset':
      return pixels && Number(pixels[1]) <= 6
    case '--app-ornament-opacity':
      return unit.test(value)
    case '--app-ease':
      return ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'].includes(value)
    default:
      if (/^--app-time-(?:press|control|popover|dialog|sheen|flow)$/.test(key)) {
        return /^\d{1,4}ms$/.test(value) && parseInt(value, 10) <= 3000
      }
      return colors.has(key) && color(value)
  }
}

function bounded(value: unknown, limit: number) {
  return typeof value === 'number' && value >= 0 && value <= limit
}

function validateBackground(input: unknown): NonNullable<ThemePreset['background']> {
  const bg = fields(input, ['color', 'endColor', 'angle', 'image', 'opacity', 'motion'])
  if (typeof bg.color !== 'string' || !hex.test(bg.color) ||
      (bg.endColor !== undefined && (typeof bg.endColor !== 'string' || !hex.test(bg.endColor))) ||
      (bg.angle !== undefined && !bounded(bg.angle, 360)) ||
      (bg.opacity !== undefined && !bounded(bg.opacity, 100)) ||
      (bg.motion !== undefined && bg.motion !== 'none' && bg.motion !== 'drift' && bg.motion !== 'aurora')) {
    throw new Error('背景颜色、角度、不透明度或动效无效。')
  }
  if (bg.image !== undefined) {
    const image = bg.image
    if (typeof image !== 'string' || image.length > maxImageLength ||
      !/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|webp;base64,UklGR)[\w+/]+={0,2}$/.test(image) ||
      image.slice(image.indexOf(',') + 1).length % 4 !== 0) {
      throw new Error('请使用编码后不超过 2 MiB 的 PNG、JPEG 或 WebP 背景图。')
    }
  }
  return { ...bg } as NonNullable<ThemePreset['background']>
}

/** The host validates again on every request and restoration. No CSS source or network URLs. */
export function validateThemePreset(input: unknown): ThemePreset {
  const data = fields(input, ['schemaVersion', 'name', 'mode', 'variables', 'background', 'effects'])
  if (data.schemaVersion !== 1 || (data.mode !== 'light' && data.mode !== 'dark') ||
      typeof data.name !== 'string' || !data.name.trim() || data.name.length > 64 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(data.name) ||
      (data.effects !== undefined && typeof data.effects !== 'boolean')) {
    throw new Error('主题名称、外观模式或格式版本无效。')
  }
  const variables: Record<string, string> = {}
  for (const [key, value] of Object.entries(fields(data.variables))) {
    if (key.length > 64 || typeof value !== 'string' || !validValue(key, value)) {
      throw new Error('不支持的主题变量或取值 · ' + key.slice(0, 64))
    }
    variables[key] = value
  }
  const preset: ThemePreset = { schemaVersion: 1, name: data.name.trim(), mode: data.mode, variables }
  if (data.background !== undefined) preset.background = validateBackground(data.background)
  if (data.effects !== undefined) preset.effects = data.effects
  return preset
}
