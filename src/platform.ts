export type PhonePlatform = 'ios' | 'android' | 'unknown'

export function detectPlatform(): PhonePlatform {
  const ua = navigator.userAgent
  if (/android/i.test(ua)) return 'android'
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  return 'unknown'
}

export function getPlatformLabel(): string {
  switch (detectPlatform()) {
    case 'ios':
      return 'iPhone'
    case 'android':
      return 'Android'
    default:
      return 'Phone'
  }
}

export function getNetworkSourceLabel(): string {
  switch (detectPlatform()) {
    case 'ios':
      return 'iPhone Wi-Fi'
    case 'android':
      return 'Android Wi-Fi'
    default:
      return 'Phone Wi-Fi'
  }
}

export function getPermissionHint(): string {
  switch (detectPlatform()) {
    case 'ios':
      return 'iOS may ask to allow Local Network access — tap Allow.'
    case 'android':
      return 'On Android, allow Wi-Fi/network access if prompted. If auto-detect fails, enter your subnet manually (e.g. 192.168.1).'
    default:
      return 'Phone and glasses must be on the same Wi-Fi network.'
  }
}

export function getReadyMessage(): string {
  switch (detectPlatform()) {
    case 'ios':
      return 'Ready. Scan runs on this iPhone — no computer required.'
    case 'android':
      return 'Ready. Scan runs on this Android phone — no computer required.'
    default:
      return 'Ready. Scan runs on this phone — no computer required.'
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return false
  const [a, b] = parts
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  return false
}

export function extractPrivateIp(candidate: string): string | null {
  const match = /(\d{1,3}(?:\.\d{1,3}){3})/.exec(candidate)
  if (!match) return null
  const ip = match[1]
  if (!isPrivateIpv4(ip) || ip.startsWith('127.')) return null
  return ip
}
