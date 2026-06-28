const DISPLAY_WIDTH = 40
const NUM_COLS = 10
const DROPLET_WIDTH = 4
const RAIN_ROWS = 12
const BAR_WIDTH = 32
const MAX_DROPLETS = 32
const FRAME_MS = 45
const MAX_QUEUE = 64

type Droplet = {
  col: number
  y: number
  speed: number
  label: string
  trail: number
}

type RainSnapshot = {
  progress: number
  lastIp?: string
  checked: number
}

function lastOctet(ip: string): string {
  const part = ip.split('.').pop()
  return part ?? ip
}

function padLine(text: string, width = DISPLAY_WIDTH): string {
  if (text.length >= width) return text.slice(0, width)
  return text + ' '.repeat(width - text.length)
}

function dropletLabel(octet: string): string {
  return octet.slice(0, 3).padStart(DROPLET_WIDTH, ' ')
}

function createDroplet(col: number, label: string): Droplet {
  return {
    col,
    y: -1 - Math.random() * 2.5,
    speed: 0.14 + Math.random() * 0.16,
    label,
    trail: 1 + Math.floor(Math.random() * 2),
  }
}

function occupiedTopColumns(droplets: Droplet[]): Set<number> {
  const occupied = new Set<number>()
  for (const droplet of droplets) {
    if (droplet.y < 1.5) occupied.add(droplet.col)
  }
  return occupied
}

function spawnDroplets(droplets: Droplet[], queue: string[]): Droplet[] {
  const next = [...droplets]
  const occupied = occupiedTopColumns(next)

  let spawned = 0
  while (queue.length > 0 && next.length < MAX_DROPLETS && spawned < 3) {
    const freeCols = Array.from({ length: NUM_COLS }, (_, col) => col).filter(col => !occupied.has(col))
    if (freeCols.length === 0) break

    const col = freeCols[Math.floor(Math.random() * freeCols.length)]
    const label = queue.shift()
    if (!label) break

    occupied.add(col)
    next.push(createDroplet(col, dropletLabel(label)))
    spawned += 1
  }

  return next
}

function updateDroplets(droplets: Droplet[]): Droplet[] {
  return droplets
    .map(droplet => ({ ...droplet, y: droplet.y + droplet.speed }))
    .filter(droplet => droplet.y < RAIN_ROWS + droplet.trail + 1)
}

function paintDroplets(droplets: Droplet[]): string[] {
  const grid = Array.from({ length: RAIN_ROWS }, () => Array(DISPLAY_WIDTH).fill(' '))

  const sorted = [...droplets].sort((a, b) => b.y - a.y)
  for (const droplet of sorted) {
    const headRow = Math.floor(droplet.y)
    const colStart = droplet.col * DROPLET_WIDTH
    const chars = droplet.label.split('')

    if (headRow >= 0 && headRow < RAIN_ROWS) {
      for (let index = 0; index < chars.length && colStart + index < DISPLAY_WIDTH; index += 1) {
        if (chars[index] !== ' ') grid[headRow][colStart + index] = chars[index]
      }
    }

    for (let trail = 1; trail <= droplet.trail; trail += 1) {
      const trailRow = headRow + trail
      if (trailRow < 0 || trailRow >= RAIN_ROWS) continue
      const mark = trail === droplet.trail ? '·' : ':'
      const center = colStart + Math.min(2, Math.max(0, droplet.label.trim().length - 1))
      if (center < DISPLAY_WIDTH) grid[trailRow][center] = mark
    }
  }

  return grid.map(row => row.join(''))
}

function buildProgressHud(progress: number): string[] {
  const pct = Math.min(100, Math.round(progress * 100))
  const filled = Math.round((pct / 100) * BAR_WIDTH)
  const empty = Math.max(0, BAR_WIDTH - filled)
  const bar = `[${'#'.repeat(filled)}${'-'.repeat(empty)}]`
  return [padLine(`SCANNING ${pct}%`), padLine(bar), padLine('R1 = stop menu?')]
}

export function buildMatrixFrame(
  tick: number,
  snapshot: RainSnapshot,
  droplets: Droplet[],
  queue: string[],
): { frame: string; droplets: Droplet[]; queue: string[] } {
  const moved = updateDroplets(droplets)

  if (snapshot.progress > 0 && snapshot.progress < 1 && queue.length === 0 && tick % 4 === 0) {
    queue.push(String((snapshot.checked % 254) + 1))
  }

  const spawned = spawnDroplets(moved, queue)
  const lines = [...buildProgressHud(snapshot.progress), ...paintDroplets(spawned)]

  return {
    frame: lines.join('\n').slice(0, 2000),
    droplets: spawned,
    queue,
  }
}

export function buildMatrixFinale(found: number): string {
  const bar = `[${'#'.repeat(BAR_WIDTH)}]`
  const lines = [
    padLine('SCAN COMPLETE'),
    padLine(bar),
    padLine(''),
    padLine(`${found} active device${found === 1 ? '' : 's'}`),
    padLine(''),
    padLine('Returning to menu...'),
  ]
  return lines.join('\n').slice(0, 2000)
}

export function createMatrixAnimator(onFrame: (text: string) => void | Promise<void>) {
  let timer: ReturnType<typeof setInterval> | null = null
  let tick = 0
  let snapshot: RainSnapshot = { progress: 0, checked: 0 }
  let droplets: Droplet[] = []
  let queue: string[] = []

  function enqueueIp(ip?: string): void {
    if (!ip) return
    const octet = lastOctet(ip)
    if (queue.length >= MAX_QUEUE) queue.shift()
    queue.push(octet)
  }

  function paint(): void {
    const result = buildMatrixFrame(tick, snapshot, droplets, queue)
    droplets = result.droplets
    queue = result.queue
    void onFrame(result.frame)
  }

  function start(): void {
    stop()
    tick = 0
    snapshot = { progress: 0, checked: 0 }
    droplets = []
    queue = []
    paint()
    timer = setInterval(() => {
      tick += 1
      paint()
    }, FRAME_MS)
  }

  function setProgress(checked: number, total: number, lastIp?: string): void {
    snapshot = {
      progress: total > 0 ? checked / total : 0,
      checked,
      lastIp,
    }
    enqueueIp(lastIp)
    paint()
  }

  async function finish(found: number): Promise<void> {
    stop()
    snapshot = { progress: 1, checked: 254 }
    for (let step = 0; step < 4; step += 1) {
      tick += 1
      paint()
      await delay(70)
    }
    await onFrame(buildMatrixFinale(found))
    await delay(1400)
  }

  function stop(): void {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  return { start, setProgress, finish, stop }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
