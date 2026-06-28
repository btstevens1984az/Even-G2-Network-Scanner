import type { NetworkDevice, NetworkStatus } from './types'
import { extractPrivateIp, getNetworkSourceLabel } from './platform'

const SCAN_MAX_MS = 30_000
const MONITOR_LOOP_PAUSE_MS = 1_500
const PROBE_TIMEOUT_MS = 220
const BATCH_SIZE = 28
const COMMON_PREFIXES = ['192.168.1', '192.168.0', '10.0.0', '172.16.0']

export type ScanState = 'idle' | 'scanning' | 'monitoring'

export type ScanProgress = {
  prefix: string
  checked: number
  total: number
  found: number
  lastIp?: string
  recent: Array<{ ip: string; alive: boolean }>
}

export interface PhoneScannerOptions {
  getSubnetPrefix: () => string | null
  getHostnameCache: () => Promise<Record<string, string>>
  setHostnameCache: (cache: Record<string, string>) => Promise<void>
  onStatus: (status: NetworkStatus) => void
  onDevices: (devices: NetworkDevice[]) => void
  onDeviceJoined: (device: NetworkDevice) => void
  onDeviceLeft: (device: { ip: string; mac: string; hostname: string }) => void
  onError: (message: string) => void
  onScanState: (state: ScanState) => void
  onScanProgress?: (progress: ScanProgress) => void
  onSessionExpired?: () => void
}

async function discoverWithConfig(iceServers: RTCIceServer[]): Promise<string | null> {
  if (typeof RTCPeerConnection === 'undefined') return null

  return new Promise(resolve => {
    const connection = new RTCPeerConnection({ iceServers })
    let settled = false

    const finish = (ip: string | null) => {
      if (settled) return
      settled = true
      connection.close()
      resolve(ip)
    }

    connection.createDataChannel('probe')
    connection.onicecandidate = event => {
      if (!event.candidate?.candidate) return
      const ip = extractPrivateIp(event.candidate.candidate)
      if (ip) finish(ip)
    }

    connection
      .createOffer()
      .then(offer => connection.setLocalDescription(offer))
      .catch(() => finish(null))

    setTimeout(() => finish(null), 4_000)
  })
}

export async function discoverLocalIp(): Promise<string | null> {
  const withoutStun = await discoverWithConfig([])
  if (withoutStun) return withoutStun
  return discoverWithConfig([{ urls: 'stun:stun.l.google.com:19302' }])
}

export function subnetFromIp(ip: string): string {
  const parts = ip.split('.')
  return `${parts[0]}.${parts[1]}.${parts[2]}`
}

function probeFetch(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS)
    fetch(url, { mode: 'no-cors', cache: 'no-store' })
      .then(() => {
        clearTimeout(timer)
        resolve(true)
      })
      .catch(() => {
        clearTimeout(timer)
        resolve(false)
      })
  })
}

function probeImage(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const image = new Image()
    const timer = setTimeout(() => {
      image.src = ''
      resolve(false)
    }, PROBE_TIMEOUT_MS)

    image.onload = () => {
      clearTimeout(timer)
      resolve(true)
    }
    image.onerror = () => {
      clearTimeout(timer)
      resolve(false)
    }
    image.src = url
  })
}

function probeXhr(ip: string, scheme: 'http' | 'https'): Promise<boolean> {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest()
    const timer = setTimeout(() => {
      xhr.abort()
      resolve(false)
    }, PROBE_TIMEOUT_MS)

    const done = (alive: boolean) => {
      clearTimeout(timer)
      resolve(alive)
    }

    xhr.onreadystatechange = () => {
      if (xhr.readyState !== 4) return
      done(xhr.status > 0)
    }
    xhr.onerror = () => done(false)
    xhr.ontimeout = () => done(false)

    try {
      xhr.open('GET', `${scheme}://${ip}/`, true)
      xhr.timeout = PROBE_TIMEOUT_MS
      xhr.send()
    } catch {
      done(false)
    }
  })
}

function probeWebSocket(ip: string, port: number): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false
    const finish = (alive: boolean) => {
      if (settled) return
      settled = true
      resolve(alive)
    }

    const timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS)

    try {
      const socket = new WebSocket(`ws://${ip}:${port}`)
      socket.onopen = () => {
        clearTimeout(timer)
        socket.close()
        finish(true)
      }
      socket.onerror = () => {
        clearTimeout(timer)
        finish(false)
      }
    } catch {
      clearTimeout(timer)
      finish(false)
    }
  })
}

async function probeHost(ip: string): Promise<boolean> {
  const stamp = Date.now()
  const urls = [
    `http://${ip}/`,
    `http://${ip}/favicon.ico?${stamp}`,
    `https://${ip}/`,
    `http://${ip}:8080/`,
    `http://${ip}:62078/`,
    `http://${ip}:7000/`,
    `http://${ip}:843/`,
    `http://${ip}:8008/`,
    `http://${ip}:8888/`,
  ]

  const attempts = [
    ...urls.map(url => probeFetch(url)),
    ...urls.slice(0, 5).map(url => probeImage(url)),
    probeXhr(ip, 'http'),
    probeXhr(ip, 'https'),
    probeWebSocket(ip, 80),
    probeWebSocket(ip, 8080),
  ]

  try {
    await Promise.any(
      attempts.map(attempt =>
        attempt.then(alive => (alive ? Promise.resolve(true) : Promise.reject(new Error('miss')))),
      ),
    )
    return true
  } catch {
    return false
  }
}

async function inferSubnetFromGateway(): Promise<string | null> {
  for (const prefix of COMMON_PREFIXES) {
    if (await probeHost(`${prefix}.1`)) return prefix
  }
  return null
}

async function resolveSubnet(manualPrefix: string | null): Promise<{ prefix: string; localIp: string | null }> {
  const localIp = await discoverLocalIp()
  if (localIp) {
    return { prefix: subnetFromIp(localIp), localIp }
  }

  if (manualPrefix) return { prefix: manualPrefix, localIp: null }

  const gatewayPrefix = await inferSubnetFromGateway()
  if (gatewayPrefix) return { prefix: gatewayPrefix, localIp: null }

  return { prefix: manualPrefix || '192.168.1', localIp: null }
}

async function resolveHostname(
  ip: string,
  isPhone: boolean,
  cache: Record<string, string>,
): Promise<string> {
  if (isPhone) return 'This phone'
  if (cache[ip] && cache[ip] !== ip) return cache[ip]
  return ip
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createPhoneScanner(options: PhoneScannerOptions) {
  let monitoring = false
  let scanning = false
  let cancelled = false
  let paused = false
  let baselineEstablished = false
  let knownDevices = new Map<string, NetworkDevice>()
  let hostnameCache: Record<string, string> = {}
  let sessionDeadline = 0
  let pauseGate: Promise<void> | null = null
  let releasePause: (() => void) | null = null

  async function loadCache(): Promise<void> {
    hostnameCache = await options.getHostnameCache()
  }

  async function saveCache(): Promise<void> {
    await options.setHostnameCache(hostnameCache)
  }

  function beginSession(): void {
    sessionDeadline = Date.now() + SCAN_MAX_MS
    cancelled = false
    paused = false
    pauseGate = null
    releasePause = null
  }

  function sessionExpired(): boolean {
    return Date.now() >= sessionDeadline
  }

  function shouldStop(): boolean {
    return cancelled || sessionExpired()
  }

  async function waitIfPaused(): Promise<boolean> {
    if (shouldStop()) return true
    if (!paused || !pauseGate) return false
    await pauseGate
    return shouldStop()
  }

  function pauseScan(): void {
    if (paused) return
    paused = true
    pauseGate = new Promise<void>(resolve => {
      releasePause = resolve
    })
  }

  function resumeScan(): void {
    paused = false
    releasePause?.()
    releasePause = null
    pauseGate = null
  }

  async function scanSubnet(
    prefix: string,
    localIp: string | null,
    onProgress: (progress: ScanProgress) => void,
  ): Promise<NetworkDevice[]> {
    const targets = Array.from({ length: 254 }, (_, index) => `${prefix}.${index + 1}`)
    const found: NetworkDevice[] = []
    const recent: Array<{ ip: string; alive: boolean }> = []
    const now = new Date().toISOString()
    let checked = 0
    let foundCount = 0

    await loadCache()

    for (let index = 0; index < targets.length; index += BATCH_SIZE) {
      if (await waitIfPaused()) break
      if (shouldStop()) break

      const batch = targets.slice(index, index + BATCH_SIZE)
      const results = await Promise.all(
        batch.map(async ip => {
          if (shouldStop()) return null

          let alive = false
          if (localIp && ip === localIp) {
            alive = true
          } else {
            alive = await probeHost(ip)
          }

          checked += 1
          recent.push({ ip, alive })
          if (recent.length > 8) recent.shift()

          onProgress({
            prefix,
            checked,
            total: 254,
            found: foundCount + (alive ? 1 : 0),
            lastIp: ip,
            recent: recent.filter(entry => entry.alive),
          })

          if (!alive) return null

          foundCount += 1
          const hostname = await resolveHostname(ip, ip === localIp, hostnameCache)

          return {
            ip,
            mac: ip === localIp ? 'phone' : '',
            hostname,
            lastSeen: now,
          } satisfies NetworkDevice
        }),
      )

      found.push(...results.filter((device): device is NetworkDevice => device !== null))
    }

    await saveCache()
    return found.sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }))
  }

  async function runScan(): Promise<boolean> {
    if (scanning) return false
    scanning = true
    options.onScanState(monitoring ? 'monitoring' : 'scanning')

    try {
      const manualPrefix = options.getSubnetPrefix()
      const { prefix, localIp } = await resolveSubnet(manualPrefix)

      const devices = await scanSubnet(prefix, localIp, progress => {
        options.onScanProgress?.(progress)
      })

      if (sessionExpired()) {
        options.onSessionExpired?.()
      }

      if (cancelled && !monitoring) {
        return true
      }

      if (shouldStop() && monitoring) {
        return true
      }

      const currentMap = new Map(devices.map(device => [device.ip, device]))
      const joined: NetworkDevice[] = []
      const left: NetworkDevice[] = []

      for (const [ip, device] of currentMap) {
        if (!knownDevices.has(ip)) joined.push(device)
      }
      for (const [ip, device] of knownDevices) {
        if (!currentMap.has(ip)) left.push(device)
      }

      knownDevices = currentMap

      options.onStatus({
        subnet: `${prefix}.0/24`,
        localIp: localIp ?? `${prefix}.x`,
        interface: getNetworkSourceLabel(),
        deviceCount: devices.length,
        lastScan: new Date().toISOString(),
      })
      options.onDevices(devices)

      if (!baselineEstablished) {
        baselineEstablished = true
        return cancelled
      }

      for (const device of joined) options.onDeviceJoined(device)
      for (const device of left) {
        options.onDeviceLeft({ ip: device.ip, mac: device.mac, hostname: device.hostname })
      }

      return cancelled
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Scan failed'
      options.onError(message)
      return false
    } finally {
      scanning = false
      if (!monitoring) {
        cancelled = false
      }
      options.onScanState(monitoring ? 'monitoring' : 'idle')
    }
  }

  function cancelScan(): void {
    cancelled = true
    resumeScan()
  }

  async function monitoringLoop(): Promise<void> {
    while (monitoring && !shouldStop()) {
      const wasCancelled = await runScan()
      if (!monitoring || shouldStop() || wasCancelled) break
      if (sessionExpired()) {
        options.onSessionExpired?.()
        break
      }
      await delay(MONITOR_LOOP_PAUSE_MS)
    }
    stopMonitoring()
  }

  function startMonitoring(): void {
    if (monitoring) return
    monitoring = true
    baselineEstablished = false
    knownDevices = new Map()
    beginSession()
    options.onScanState('monitoring')
    void monitoringLoop()
  }

  function stopMonitoring(): void {
    monitoring = false
    cancelled = true
    scanning = false
    paused = false
    resumeScan()
    baselineEstablished = false
    knownDevices = new Map()
    options.onScanState('idle')
  }

  function resetBaseline(): void {
    baselineEstablished = false
    knownDevices = new Map()
  }

  function isMonitoring(): boolean {
    return monitoring
  }

  function isScanning(): boolean {
    return scanning || monitoring
  }

  function getRemainingMs(): number {
    return Math.max(0, sessionDeadline - Date.now())
  }

  return {
    beginSession,
    startMonitoring,
    stopMonitoring,
    cancelScan,
    pauseScan,
    resumeScan,
    resetBaseline,
    runScanOnce: runScan,
    isMonitoring,
    isScanning,
    getRemainingMs,
    SCAN_MAX_MS,
  }
}
