import {
  waitForEvenAppBridge,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import type { NetworkDevice, NetworkStatus } from './types'
import { createPhoneScanner } from './phone-scanner'
import { createGlassesUi } from './glasses-ui'
import { createMatrixAnimator } from './matrix-effect'

const STORAGE_SUBNET = 'netscan_subnet_prefix'
const STORAGE_MONITORING = 'netscan_monitoring'
const STORAGE_HOST_CACHE = 'netscan_host_cache'

const bridge = await waitForEvenAppBridge()
const ui = createGlassesUi(bridge)

let status: NetworkStatus | null = null
let devices: NetworkDevice[] = []
let subnetPrefix = (await bridge.getLocalStorage(STORAGE_SUBNET)) ?? '192.168.1'
let matrixMode = false
let confirmPending = false
let endingSession = false

const matrix = createMatrixAnimator(text => ui.updateMatrix(text))

function formatDeviceLabel(device: NetworkDevice): string {
  if (device.hostname && device.hostname !== device.ip) {
    return `${device.hostname} — ${device.ip}`.slice(0, 64)
  }
  return device.ip
}

function deviceLabels(): string[] {
  return devices.map(formatDeviceLabel)
}

function activeDeviceCount(): number {
  return devices.length
}

function subnetLabel(): string {
  return subnetPrefix || 'Auto'
}

async function loadHostnameCache(): Promise<Record<string, string>> {
  try {
    const raw = await bridge.getLocalStorage(STORAGE_HOST_CACHE)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

async function saveHostnameCache(cache: Record<string, string>): Promise<void> {
  await bridge.setLocalStorage(STORAGE_HOST_CACHE, JSON.stringify(cache))
}

function formatDashboard(): string {
  const monitoring = ui.getState().monitoring ? 'ON' : 'OFF'
  const count = activeDeviceCount()

  if (!status) {
    return [
      'NET SCANNER',
      '',
      `Active devices: ${count}`,
      `Monitoring: ${monitoring}`,
      `Subnet: ${subnetLabel()}`,
      '',
      'Scans run max 30 sec.',
      'R1 during scan = stop',
    ].join('\n')
  }

  const lines = [
    `Active devices: ${count}`,
    `Monitoring: ${monitoring}`,
    `Subnet: ${status.subnet}`,
    `Phone: ${status.localIp}`,
    `Updated: ${new Date(status.lastScan).toLocaleTimeString()}`,
    '',
    'Hosts with open ports',
    'or web services are listed.',
  ]

  if (devices.length > 0) {
    lines.push('', 'Recent:')
    for (const device of devices.slice(0, 6)) {
      lines.push(`• ${formatDeviceLabel(device)}`)
    }
  }

  lines.push('', 'Swipe to scroll.')
  return lines.join('\n').slice(0, 2000)
}

async function syncDeviceUi(): Promise<void> {
  ui.patch({
    statusText: formatDashboard(),
    deviceLabels: deviceLabels(),
    activeDeviceCount: activeDeviceCount(),
    subnetLabel: subnetLabel(),
  })

  const screen = ui.getState().screen
  if (screen === 'menu') {
    await ui.render('menu')
  } else if (screen === 'dashboard') {
    await ui.updateDashboard()
  }
}

async function endScanSession(): Promise<void> {
  if (endingSession) return
  endingSession = true
  try {
    matrix.stop()
    matrixMode = false
    confirmPending = false
    scanner.stopMonitoring()
    await bridge.setLocalStorage(STORAGE_MONITORING, 'false')
    ui.patch({ monitoring: false, scanning: false })
    await ui.goToMenu()
  } finally {
    endingSession = false
  }
}

async function forceStopScan(): Promise<void> {
  scanner.cancelScan()
  await endScanSession()
}

async function handleSessionExpired(): Promise<void> {
  if (!matrixMode || endingSession) return
  matrix.stop()
  await ui.showAlert('Scan limit reached (30 sec)', 1_800)
  await forceStopScan()
}

const scanner = createPhoneScanner({
  getSubnetPrefix: () => subnetPrefix || null,
  getHostnameCache: loadHostnameCache,
  setHostnameCache: saveHostnameCache,
  onStatus: data => {
    status = data
    void syncDeviceUi()
  },
  onDevices: data => {
    devices = data
    void syncDeviceUi()
  },
  onDeviceJoined: device => {
    devices = [device, ...devices.filter(d => d.ip !== device.ip)].slice(0, 50)
    if (matrixMode && !confirmPending) {
      void ui.showAlert(
        ['!! NEW DEVICE !!', '', device.hostname || device.ip, device.ip].join('\n'),
        4_000,
      )
    }
    void syncDeviceUi()
  },
  onDeviceLeft: device => {
    devices = devices.filter(d => d.ip !== device.ip)
    if (matrixMode && !confirmPending) {
      void ui.showAlert(
        ['!! DEVICE LEFT !!', '', device.hostname || device.ip, device.ip].join('\n'),
        4_000,
      )
    }
    void syncDeviceUi()
  },
  onError: message => {
    matrix.stop()
    matrixMode = false
    void ui.showAlert(['Scan error', '', message].join('\n'), 5_000)
  },
  onScanState: state => {
    const monitoring = scanner.isMonitoring()
    const scanning = state === 'scanning' || state === 'monitoring'
    ui.patch({ monitoring, scanning })
    if (state === 'idle' && matrixMode && !confirmPending && !scanner.isScanning()) {
      void endScanSession()
    }
  },
  onScanProgress: progress => {
    matrix.setProgress(progress.checked, progress.total, progress.lastIp)
  },
  onSessionExpired: () => {
    void handleSessionExpired()
  },
})

function isDoubleTap(eventType: OsEventTypeList | null | undefined): boolean {
  return eventType === OsEventTypeList.DOUBLE_CLICK_EVENT
}

function isScrollEvent(eventType: OsEventTypeList | null | undefined): boolean {
  return (
    eventType === OsEventTypeList.SCROLL_TOP_EVENT ||
    eventType === OsEventTypeList.SCROLL_BOTTOM_EVENT
  )
}

function isSelectTap(eventType: OsEventTypeList | null | undefined): boolean {
  return (
    eventType === OsEventTypeList.CLICK_EVENT ||
    eventType === undefined ||
    eventType === null
  )
}

async function runMatrixScan(): Promise<void> {
  matrixMode = true
  scanner.beginSession()
  scanner.resetBaseline()
  ui.patch({ scanning: true })
  await ui.showMatrix()
  matrix.start()

  try {
    const cancelled = await scanner.runScanOnce()
    if (!cancelled && matrixMode && !confirmPending) {
      await matrix.finish(activeDeviceCount())
    }
  } finally {
    if (matrixMode && !confirmPending) {
      await endScanSession()
    }
  }
}

async function startMonitoringFromGlasses(): Promise<void> {
  await bridge.setLocalStorage(STORAGE_MONITORING, 'true')
  matrixMode = true
  scanner.beginSession()
  scanner.resetBaseline()
  ui.patch({ scanning: true, monitoring: true })
  await ui.showMatrix()
  matrix.start()
  scanner.startMonitoring()
}

async function requestStopScan(): Promise<void> {
  if (confirmPending || ui.getState().screen === 'confirm') return
  confirmPending = true
  scanner.pauseScan()
  matrix.stop()
  await ui.showConfirm('Go to main menu?')
}

async function handleConfirmSelect(yes: boolean): Promise<void> {
  confirmPending = false

  if (yes) {
    await forceStopScan()
    return
  }

  if (scanner.getRemainingMs() <= 0) {
    await forceStopScan()
    return
  }

  scanner.resumeScan()
  matrixMode = true
  await ui.showMatrix()
  matrix.start()
}

async function handleMenuSelect(index: number): Promise<void> {
  const action = ui.menuAction(index)
  switch (action) {
    case 'dashboard':
      ui.patch({ statusText: formatDashboard() })
      await ui.render('dashboard')
      break
    case 'devices':
      ui.patch({ deviceLabels: deviceLabels(), activeDeviceCount: activeDeviceCount() })
      await ui.render('devices')
      break
    case 'toggle':
      if (scanner.isMonitoring()) {
        await forceStopScan()
      } else {
        await startMonitoringFromGlasses()
      }
      break
    case 'scan':
      await runMatrixScan()
      break
    case 'subnet':
      await ui.render('subnet')
      break
    case 'exit':
      matrix.stop()
      scanner.stopMonitoring()
      bridge.shutDownPageContainer(1)
      break
  }
}

async function handleSubnetSelect(index: number): Promise<void> {
  const action = ui.subnetAction(index)
  if (action === 'back') {
    await ui.goToMenu()
    return
  }
  if (action === null) return

  subnetPrefix = action
  await bridge.setLocalStorage(STORAGE_SUBNET, subnetPrefix)
  ui.patch({ subnetLabel: subnetLabel() })
  await ui.showAlert(`Subnet: ${subnetLabel() || 'Auto'}`, 2_500)
  await ui.goToMenu()
}

async function handleListTap(itemName: string | undefined, index: number): Promise<void> {
  const screen = ui.getState().screen

  if (screen === 'confirm') {
    if (ui.isConfirmYes(index, itemName)) {
      await handleConfirmSelect(true)
    } else if (ui.isConfirmNo(index, itemName)) {
      await handleConfirmSelect(false)
    }
    return
  }

  if (screen === 'menu') {
    await handleMenuSelect(index)
    return
  }

  if (screen === 'subnet') {
    if (ui.isSubnetBack(index, itemName)) {
      await ui.goToMenu()
      return
    }
    await handleSubnetSelect(index)
    return
  }

  if (screen === 'devices') {
    if (ui.isDevicesBack(index, itemName)) {
      await ui.goToMenu()
      return
    }
    if (itemName === 'Run Scan Now') {
      await runMatrixScan()
    }
  }
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const listType = event.listEvent?.eventType ?? null
  const textType = event.textEvent?.eventType ?? null
  const sysType = event.sysEvent?.eventType ?? null

  if (ui.getState().screen === 'confirm') {
    if (isScrollEvent(listType)) return
    if (event.listEvent && isSelectTap(listType)) {
      void handleListTap(
        event.listEvent.currentSelectItemName,
        event.listEvent.currentSelectItemIndex ?? 0,
      )
    }
    return
  }

  if (matrixMode) {
    if (isDoubleTap(sysType) || isDoubleTap(textType)) {
      matrix.stop()
      scanner.stopMonitoring()
      bridge.shutDownPageContainer(1)
      return
    }
    if (isSelectTap(sysType) || isSelectTap(textType)) {
      void requestStopScan()
    }
    return
  }

  if (isDoubleTap(listType) || isDoubleTap(textType) || isDoubleTap(sysType)) {
    matrix.stop()
    scanner.stopMonitoring()
    bridge.shutDownPageContainer(1)
    return
  }

  if (
    sysType === OsEventTypeList.SYSTEM_EXIT_EVENT ||
    sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT
  ) {
    unsubscribe()
    matrix.stop()
    scanner.stopMonitoring()
    return
  }

  if (event.listEvent) {
    if (isScrollEvent(listType)) return
    if (!isSelectTap(listType)) return
    void handleListTap(
      event.listEvent.currentSelectItemName,
      event.listEvent.currentSelectItemIndex ?? 0,
    ).catch(() => {
      void ui.goToMenu()
    })
  }
})

await ui.init()
await syncDeviceUi()

if (!subnetPrefix) {
  subnetPrefix = '192.168.1'
  await bridge.setLocalStorage(STORAGE_SUBNET, subnetPrefix)
}
ui.patch({ subnetLabel: subnetLabel() })
await ui.render('menu')
