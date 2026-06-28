export interface NetworkDevice {
  ip: string
  mac: string
  hostname: string
  lastSeen: string
}

export interface NetworkStatus {
  subnet: string
  localIp: string
  interface: string
  deviceCount: number
  lastScan: string
}

export type ServerMessage =
  | { type: 'status'; data: NetworkStatus }
  | { type: 'devices'; data: NetworkDevice[] }
  | { type: 'device-joined'; data: NetworkDevice }
  | { type: 'device-left'; data: { ip: string; mac: string; hostname: string } }
  | { type: 'alert'; data: { title: string; body: string } }
  | { type: 'error'; data: { message: string } }
