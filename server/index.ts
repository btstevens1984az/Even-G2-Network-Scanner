import http from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  diffDevices,
  getLocalNetwork,
  resolveHostnames,
  scanNetwork,
  type NetworkDevice,
} from './scanner.js'

const PORT = Number(process.env.PORT ?? 8787)
const SCAN_INTERVAL_MS = Number(process.env.SCAN_INTERVAL_MS ?? 30_000)

type ClientMessage = { type: 'hello'; client?: string }

const clients = new Set<WebSocket>()
let knownDevices = new Map<string, NetworkDevice>()
let baselineEstablished = false
let scanning = false

function broadcast(payload: unknown): void {
  const data = JSON.stringify(payload)
  for (const client of clients) {
    if (client.readyState === client.OPEN) {
      client.send(data)
    }
  }
}

async function runScan(): Promise<void> {
  if (scanning) return
  scanning = true

  try {
    const network = await getLocalNetwork()
    if (!network) {
      broadcast({ type: 'error', data: { message: 'No active IPv4 network interface found.' } })
      return
    }

    const scanned = await scanNetwork(network)
    const devices = await resolveHostnames(scanned)
    const { joined, left } = diffDevices(knownDevices, devices)

    knownDevices = new Map(devices.map(device => [device.mac || device.ip, device]))

    broadcast({
      type: 'status',
      data: {
        subnet: network.subnet,
        localIp: network.localIp,
        interface: network.interface,
        deviceCount: devices.length,
        lastScan: new Date().toISOString(),
      },
    })

    broadcast({ type: 'devices', data: devices })

    if (!baselineEstablished) {
      baselineEstablished = true
      console.log(`[baseline] tracking ${devices.length} devices`)
    } else {
      for (const device of joined) {
        broadcast({ type: 'device-joined', data: device })
        console.log(`[join] ${device.hostname} ${device.ip} ${device.mac}`)
      }

      for (const device of left) {
        broadcast({
          type: 'device-left',
          data: {
            ip: device.ip,
            mac: device.mac,
            hostname: device.hostname,
          },
        })
        console.log(`[left] ${device.hostname} ${device.ip}`)
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown scan error'
    broadcast({ type: 'error', data: { message } })
    console.error('[scan-error]', message)
  } finally {
    scanning = false
  }
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, clients: clients.size }))
    return
  }

  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('G2 Network Scanner server is running.\nConnect via WebSocket on this port.\n')
    return
  }

  res.writeHead(404)
  res.end('Not found')
})

const wss = new WebSocketServer({ server })

wss.on('connection', socket => {
  clients.add(socket)
  console.log(`[ws] client connected (${clients.size} total)`)

  socket.on('message', raw => {
    try {
      const message = JSON.parse(String(raw)) as ClientMessage
      if (message.type === 'hello') {
        void runScan()
      }
    } catch {
      // ignore
    }
  })

  socket.on('close', () => {
    clients.delete(socket)
    console.log(`[ws] client disconnected (${clients.size} total)`)
  })

  void runScan()
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`G2 Network Scanner server listening on ws://0.0.0.0:${PORT}`)
  console.log(`Health check: http://0.0.0.0:${PORT}/health`)
  console.log(`Scan interval: ${SCAN_INTERVAL_MS}ms`)
})

setInterval(() => {
  if (clients.size > 0) {
    void runScan()
  }
}, SCAN_INTERVAL_MS)

process.on('SIGINT', () => {
  console.log('\nShutting down...')
  wss.close()
  server.close(() => process.exit(0))
})
