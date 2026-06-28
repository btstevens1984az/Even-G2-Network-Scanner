import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface NetworkDevice {
  ip: string
  mac: string
  hostname: string
  lastSeen: string
}

export interface LocalNetworkInfo {
  subnet: string
  localIp: string
  interface: string
  prefixLength: number
}

export async function getLocalNetwork(): Promise<LocalNetworkInfo | null> {
  const interfaces = os.networkInterfaces()

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue
    if (name === 'lo0' || name.startsWith('utun') || name.startsWith('awdl')) continue

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue

      const prefixLength = netmaskToPrefix(entry.netmask)
      const subnet = `${entry.address.split('.').slice(0, 3).join('.')}.0/${prefixLength}`

      return {
        subnet,
        localIp: entry.address,
        interface: name,
        prefixLength,
      }
    }
  }

  return null
}

function netmaskToPrefix(netmask: string): number {
  return netmask
    .split('.')
    .map(part => Number(part).toString(2).padStart(8, '0'))
    .join('')
    .replace(/0+$/, '').length
}

export async function scanNetwork(network: LocalNetworkInfo): Promise<NetworkDevice[]> {
  const [arpDevices, pingDevices] = await Promise.all([
    readArpTable(),
    pingSweep(network),
  ])

  const merged = new Map<string, NetworkDevice>()

  for (const device of [...arpDevices, ...pingDevices]) {
    const key = device.mac || device.ip
    const existing = merged.get(key)
    if (!existing || existing.hostname === device.ip) {
      merged.set(key, device)
    }
  }

  return [...merged.values()].sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }))
}

async function readArpTable(): Promise<NetworkDevice[]> {
  try {
    const { stdout } = await execFileAsync('arp', ['-an'])
    const devices: NetworkDevice[] = []
    const now = new Date().toISOString()

    for (const line of stdout.split('\n')) {
      const match = line.match(/\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f:]+) on .+ \[([^\]]+)\]/)
      if (!match) continue

      const [, ip, mac, state] = match
      if (state === 'incomplete' || mac === '(incomplete)') continue

      devices.push({
        ip,
        mac: mac.toLowerCase(),
        hostname: ip,
        lastSeen: now,
      })
    }

    return devices
  } catch {
    return []
  }
}

async function pingSweep(network: LocalNetworkInfo): Promise<NetworkDevice[]> {
  const base = network.localIp.split('.').slice(0, 3).join('.')
  const targets = Array.from({ length: 254 }, (_, index) => `${base}.${index + 1}`)
  const now = new Date().toISOString()

  const results: NetworkDevice[] = [
    {
      ip: network.localIp,
      mac: 'local',
      hostname: os.hostname(),
      lastSeen: now,
    },
  ]

  const batchSize = 32
  for (let index = 0; index < targets.length; index += batchSize) {
    const batch = targets.slice(index, index + batchSize)
    const batchResults = await Promise.all(
      batch.map(async ip => {
        if (ip === network.localIp) return null
        const alive = await pingHost(ip)
        if (!alive) return null
        return {
          ip,
          mac: '',
          hostname: ip,
          lastSeen: now,
        } satisfies NetworkDevice
      }),
    )
    results.push(...batchResults.filter((device): device is NetworkDevice => device !== null))
  }

  return results
}

async function pingHost(ip: string): Promise<boolean> {
  const args = process.platform === 'win32'
    ? ['-n', '1', '-w', '250', ip]
    : ['-c', '1', '-W', '250', ip]

  try {
    await execFileAsync('ping', args)
    return true
  } catch {
    return false
  }
}

export function diffDevices(
  previous: Map<string, NetworkDevice>,
  current: NetworkDevice[],
): { joined: NetworkDevice[]; left: NetworkDevice[] } {
  const currentMap = new Map<string, NetworkDevice>()
  for (const device of current) {
    const key = device.mac || device.ip
    currentMap.set(key, device)
  }

  const joined: NetworkDevice[] = []
  const left: NetworkDevice[] = []

  for (const [key, device] of currentMap) {
    if (!previous.has(key)) {
      joined.push(device)
    }
  }

  for (const [key, device] of previous) {
    if (!currentMap.has(key)) {
      left.push(device)
    }
  }

  return { joined, left }
}

export async function resolveHostnames(devices: NetworkDevice[]): Promise<NetworkDevice[]> {
  const resolved = await Promise.all(
    devices.map(async device => {
      if (device.hostname !== device.ip) return device
      const hostname = await lookupHostname(device.ip)
      return { ...device, hostname }
    }),
  )

  return resolved
}

async function lookupHostname(ip: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('host', [ip])
    const match = stdout.match(/domain name pointer (.+)\./)
    return match?.[1] ?? ip
  } catch {
    return ip
  }
}
