/** Preset names are real CSS @keyframes shipped in themes/base.scss. */
export const OBJECT_ANIMATION_EFFECTS = [
  {value: 'fade', label: '淡入', category: 'entrance'},
  {value: 'slide', label: '飞入', category: 'entrance'},
  {value: 'zoom', label: '缩放', category: 'entrance'},
  {value: 'bounce', label: '弹入', category: 'entrance'},
  {value: 'flip', label: '翻入', category: 'entrance'},
  {value: 'rotate', label: '旋入', category: 'entrance'},
  {value: 'roll', label: '滚入', category: 'entrance'},
  {value: 'drop', label: '落入', category: 'entrance'},
  {value: 'pulse', label: '呼吸', category: 'emphasis'},
  {value: 'swing', label: '摇摆', category: 'emphasis'},
  {value: 'heartbeat', label: '心跳', category: 'emphasis'},
  {value: 'shake', label: '抖动', category: 'emphasis'},
  {value: 'hop', label: '弹跳', category: 'emphasis'},
  {value: 'float', label: '漂浮', category: 'emphasis'},
  {value: 'wobble', label: '晃动', category: 'emphasis'},
  {value: 'spin', label: '旋转', category: 'emphasis'},
] as const
export type ObjectAnimationEffect = typeof OBJECT_ANIMATION_EFFECTS[number]['value']
export interface ObjectAnimationConfig {
  effect: ObjectAnimationEffect
  duration: number
  delay: number
  iterations: number | 'infinite'
  direction: 'up' | 'down' | 'left' | 'right'
  easing: string
  playbackDirection: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse'
  fill: 'none' | 'forwards' | 'backwards' | 'both'
}
const names: Record<Exclude<ObjectAnimationEffect, 'slide'>, string> = {
  fade: 'bc-fade-in', zoom: 'bc-zoom-in', bounce: 'bc-bounce-in', pulse: 'bc-pulse', swing: 'bc-swing',
  flip: 'bc-flip-in', rotate: 'bc-rotate-in', roll: 'bc-roll-in', drop: 'bc-drop-in',
  heartbeat: 'bc-heartbeat', shake: 'bc-shake', hop: 'bc-hop', float: 'bc-float', wobble: 'bc-wobble', spin: 'bc-spin',
}
const directions = ['up', 'down', 'left', 'right']
const playbackDirections = ['normal', 'reverse', 'alternate', 'alternate-reverse']
const fills = ['none', 'forwards', 'backwards', 'both']
function validEasing(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (/^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/.test(value)) return true
  const bezier = /^cubic-bezier\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/.exec(value)
  if (bezier) {
    const values = bezier.slice(1).map(Number)
    return values.every(Number.isFinite) && values[0]! >= 0 && values[0]! <= 1 && values[2]! >= 0 && values[2]! <= 1
  }
  return /^steps\([1-9]\d*(?:,\s*(?:start|end|jump-start|jump-end|jump-both))?\)$/.test(value)
}

export function normalizeObjectAnimation(value: unknown): ObjectAnimationConfig | null {
  let input: Partial<ObjectAnimationConfig>
  if (typeof value === 'string') {
    const tokens = value.trim().match(/[a-z-]+\([^)]*\)|[^\s]+/gi) ?? []
    input = {easing: 'ease', fill: 'none'}
    let times = 0
    const seen = new Set<string>()
    for (const token of tokens) {
      let category: string
      const effect = Object.entries(names).find(([, name]) => name === token)?.[0] as ObjectAnimationEffect | undefined
      const slide = /^bc-slide-in-(up|down|left|right)$/.exec(token)
      if (effect || slide) {
        category = 'name'; input.effect = effect ?? 'slide'
        if (slide) input.direction = slide[1] as ObjectAnimationConfig['direction']
      } else if (/^\d*\.?\d+(ms|s)$/.test(token)) {
        category = `time-${times}`
        const milliseconds = parseFloat(token) * (token.endsWith('ms') ? 1 : 1000)
        if (++times > 2 || !Number.isFinite(milliseconds)) return null
        if (times === 1) input.duration = milliseconds; else input.delay = milliseconds
      } else if (validEasing(token)) { category = 'easing'; input.easing = token }
      else if (token === 'infinite' || /^\d+$/.test(token)) {
        category = 'iterations'; input.iterations = token === 'infinite' ? token : Number(token)
      } else if (playbackDirections.includes(token)) { category = 'direction'; input.playbackDirection = token as ObjectAnimationConfig['playbackDirection'] }
      else if (fills.includes(token)) { category = 'fill'; input.fill = token as ObjectAnimationConfig['fill'] }
      else if (token === 'running') category = 'state'
      else return null
      if (seen.has(category)) return null
      seen.add(category)
    }
    if (!times) return null
  } else if (value && typeof value === 'object') input = value as Partial<ObjectAnimationConfig>
  else return null
  if (!OBJECT_ANIMATION_EFFECTS.some(item => item.value === input.effect)) return null
  const bounded = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : fallback
  return {
    effect: input.effect!, duration: bounded(input.duration, 600, 100, 10000),
    delay: bounded(input.delay, 0, 0, 10000),
    iterations: input.iterations === 'infinite' ? 'infinite' : bounded(input.iterations, 1, 1, 10),
    direction: directions.includes(input.direction ?? '') ? input.direction! : 'up',
    easing: validEasing(input.easing) ? input.easing : 'ease-out',
    playbackDirection: playbackDirections.includes(input.playbackDirection ?? '') ? input.playbackDirection! : 'normal',
    fill: fills.includes(input.fill ?? '') ? input.fill! : 'both',
  }
}

export function storeObjectAnimation(value: unknown): string | null {
  const config = normalizeObjectAnimation(value)
  if (!config) return null
  const name = config.effect === 'slide' ? `bc-slide-in-${config.direction}` : names[config.effect]
  return `${name} ${config.duration}ms ${config.easing} ${config.delay}ms ${config.iterations} ${config.playbackDirection} ${config.fill}`
}

interface AnimationTarget {
  id: string
  config: ObjectAnimationConfig
  signature: string
  visible: boolean
  suspended: boolean
  resumeTime?: number
  animation?: Animation
  restore?: () => void
}

/** Browser-only presentation. No model writes, Angular dependencies or scroll measurements. */
export class ObjectAnimationPlayer {
  private readonly targets = new Map<HTMLElement, AnimationTarget>()
  private readonly played = new Map<string, string>()
  private readonly observer?: IntersectionObserver
  private readonly motion: MediaQueryList
  private readonly print: MediaQueryList
  private enabled = false
  private printing = false
  private destroyed = false

  constructor(private readonly owner: Document) {
    const view = owner.defaultView!
    this.motion = view.matchMedia('(prefers-reduced-motion: reduce)')
    this.print = view.matchMedia('print')
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const element = entry.target as HTMLElement
          const target = this.targets.get(element)
          if (!target) continue
          target.visible = entry.isIntersecting && entry.intersectionRatio > 0
          if (target.visible) this.autoplay(element, target)
          else this.stop(element)
        }
      }, {threshold: 0})
    }
    this.motion.addEventListener('change', this.refresh)
    this.print.addEventListener('change', this.refresh)
    view.addEventListener('beforeprint', this.beforePrint)
    view.addEventListener('afterprint', this.afterPrint)
    owner.addEventListener('visibilitychange', this.visibilityChange)
  }

  get reducedMotion(): boolean { return this.motion.matches }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.played.clear()
    this.stopAll()
    this.refresh()
  }

  set(element: HTMLElement, id: string, value: unknown, suspended = false): void {
    const config = normalizeObjectAnimation(value)
    if (!config || this.destroyed) { this.remove(element); return }
    const signature = storeObjectAnimation(config)!
    const previous = this.targets.get(element)
    if (previous?.id === id && previous.signature === signature) {
      this.setSuspended(element, suspended)
      this.autoplay(element, previous)
      return
    }
    this.stop(element)
    const target: AnimationTarget = {id, config, signature, suspended, visible: previous?.visible ?? false}
    this.targets.set(element, target)
    this.observer?.observe(element)
    this.autoplay(element, target)
  }

  remove(element: HTMLElement): void {
    this.stop(element)
    this.observer?.unobserve(element)
    this.targets.delete(element)
  }

  forget(id: string): void { this.played.delete(id) }

  preview(element: HTMLElement, onFinish?: () => void): boolean {
    const target = this.targets.get(element)
    return !!target && this.start(element, target, true, onFinish)
  }

  setSuspended(element: HTMLElement, suspended: boolean): void {
    const target = this.targets.get(element)
    if (!target || target.suspended === suspended) return
    target.suspended = suspended
    if (suspended) {
      const time = target.animation?.currentTime
      this.stop(element)
      if (typeof time === 'number') target.resumeTime = time
    } else this.autoplay(element, target)
  }

  stop(element: HTMLElement): void {
    const target = this.targets.get(element)
    if (!target) return
    target.animation?.cancel()
    target.animation = undefined
    target.resumeTime = undefined
    target.restore?.()
    target.restore = undefined
  }

  stopAll(): void { for (const element of this.targets.keys()) this.stop(element) }

  private autoplay(element: HTMLElement, target: AnimationTarget): void {
    if (!this.enabled || target.suspended || !target.visible || target.animation || this.owner.hidden) return
    if (target.resumeTime === undefined && target.config.iterations !== 'infinite' && this.played.get(target.id) === target.signature) return
    const time = target.resumeTime
    if (this.start(element, target, false, undefined, time)) {
      this.played.set(target.id, target.signature)
    }
  }

  private start(element: HTMLElement, target: AnimationTarget, preview: boolean, onFinish?: () => void, resumeTime?: number): boolean {
    this.stop(element)
    if (this.destroyed || this.motion.matches || this.print.matches || this.printing ||
      this.owner.hidden || !element.isConnected || typeof element.getAnimations !== 'function') return false
    element.getAnimations()
    const config = target.config
    const original = element.style.animation
    const priority = element.style.getPropertyPriority('animation')
    target.restore = () => {
      if (original) element.style.setProperty('animation', original, priority)
      else element.style.removeProperty('animation')
      element.removeAttribute('data-bc-animating')
    }
    element.setAttribute('data-bc-animating', '')
    element.style.animation = storeObjectAnimation(preview && config.iterations === 'infinite'
      ? {...config, iterations: 2} : config)!
    const animationName = storeObjectAnimation(config)!.split(' ')[0]
    const animation = element.getAnimations().find(item =>
      'animationName' in item && (item as CSSAnimation).animationName === animationName &&
      (item.effect as KeyframeEffect | null)?.target === element)
    if (!animation) { this.stop(element); return false }
    target.animation = animation
    if (resumeTime !== undefined) animation.currentTime = resumeTime
    animation.onfinish = () => {
      if (target.animation === animation) {
        this.stop(element)
        onFinish?.()
      }
    }
    return true
  }

  private readonly refresh = (): void => {
    if (this.motion.matches || this.print.matches || this.printing) { this.stopAll(); return }
    for (const [element, target] of this.targets) this.autoplay(element, target)
  }
  private readonly beforePrint = (): void => { this.printing = true; this.stopAll() }
  private readonly afterPrint = (): void => { this.printing = false; this.refresh() }
  private readonly visibilityChange = (): void => {
    for (const target of this.targets.values()) {
      if (this.owner.hidden) target.animation?.pause()
      else if (target.animation?.playState === 'paused') target.animation.play()
    }
    if (!this.owner.hidden) this.refresh()
  }

  destroy(): void {
    this.destroyed = true
    this.stopAll()
    this.observer?.disconnect()
    this.targets.clear()
    this.played.clear()
    this.motion.removeEventListener('change', this.refresh)
    this.print.removeEventListener('change', this.refresh)
    this.owner.defaultView?.removeEventListener('beforeprint', this.beforePrint)
    this.owner.defaultView?.removeEventListener('afterprint', this.afterPrint)
    this.owner.removeEventListener('visibilitychange', this.visibilityChange)
  }
}
