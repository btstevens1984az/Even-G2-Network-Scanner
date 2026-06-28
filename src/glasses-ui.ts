import {
  ListContainerProperty,
  ListItemContainerProperty,
  TextContainerProperty,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'

export type Screen = 'menu' | 'dashboard' | 'devices' | 'subnet' | 'matrix' | 'alert' | 'confirm'

const TITLE_ID = 1
const BODY_ID = 2
const MENU_LIST_ID = 10
const DEVICES_LIST_ID = 11
const SUBNET_LIST_ID = 12
const CONFIRM_LIST_ID = 13

const SUBNET_OPTIONS = ['Auto detect', '192.168.1', '192.168.0', '10.0.0', 'Back to Menu']
const MENU_TITLE = 'NET SCANNER — R1/tap select'

export interface GlassesUiState {
  screen: Screen
  monitoring: boolean
  scanning: boolean
  subnetLabel: string
  statusText: string
  deviceLabels: string[]
  activeDeviceCount: number
  matrixText: string
  alertText: string
  confirmText: string
  previousScreen: Screen
}

export function createGlassesUi(bridge: EvenAppBridge) {
  let state: GlassesUiState = {
    screen: 'menu',
    monitoring: false,
    scanning: false,
    subnetLabel: 'Auto',
    statusText: 'Loading...',
    deviceLabels: [],
    activeDeviceCount: 0,
    matrixText: '',
    alertText: '',
    confirmText: 'Go to main menu?',
    previousScreen: 'menu',
  }

  let renderChain: Promise<void> = Promise.resolve()
  let renderGeneration = 0

  function menuItems(): string[] {
    return [
      'Dashboard',
      `Devices (${state.activeDeviceCount})`,
      state.monitoring ? 'Stop Monitoring' : 'Start Monitoring',
      'Scan Now',
      `Subnet: ${state.subnetLabel}`,
      'Exit',
    ].map(item => item.slice(0, 64))
  }

  function devicesItems(): string[] {
    return state.deviceLabels.length > 0
      ? [...state.deviceLabels.slice(0, 18), 'Back to Menu']
      : ['No active devices', 'Run Scan Now', 'Back to Menu']
  }

  function titleBar(text: string, capture = 0): TextContainerProperty {
    return new TextContainerProperty({
      xPosition: 4,
      yPosition: 2,
      width: 568,
      height: 32,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 2,
      containerID: TITLE_ID,
      containerName: 'title',
      content: text.slice(0, 2000),
      isEventCapture: capture,
    })
  }

  function bodyText(content: string, capture = 1): TextContainerProperty {
    return new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 2,
      containerID: BODY_ID,
      containerName: 'body',
      content: content.slice(0, 2000),
      isEventCapture: capture,
    })
  }

  function buildList(
    items: string[],
    containerID: number,
    containerName: string,
  ): ListContainerProperty {
    return new ListContainerProperty({
      xPosition: 4,
      yPosition: 36,
      width: 568,
      height: 248,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 2,
      containerID,
      containerName,
      itemContainer: new ListItemContainerProperty({
        itemCount: items.length,
        itemWidth: 0,
        isItemSelectBorderEn: 1,
        itemName: items.map(item => item.slice(0, 64)),
      }),
      isEventCapture: 1,
    })
  }

  function pageConfig(screen: Screen) {
    switch (screen) {
      case 'menu':
        return {
          total: 2,
          texts: [titleBar(MENU_TITLE)],
          lists: [buildList(menuItems(), MENU_LIST_ID, 'menu-list')],
        }
      case 'dashboard':
        return {
          total: 2,
          texts: [titleBar('Dashboard — swipe scroll'), bodyText(state.statusText, 1)],
          lists: [],
        }
      case 'devices':
        return {
          total: 2,
          texts: [titleBar(`Devices (${state.activeDeviceCount})`)],
          lists: [buildList(devicesItems(), DEVICES_LIST_ID, 'devices-list')],
        }
      case 'subnet':
        return {
          total: 2,
          texts: [titleBar('Subnet — tap to select')],
          lists: [buildList(SUBNET_OPTIONS, SUBNET_LIST_ID, 'subnet-list')],
        }
      case 'matrix':
        return {
          total: 1,
          texts: [bodyText(state.matrixText, 1)],
          lists: [],
        }
      case 'alert':
        return {
          total: 1,
          texts: [bodyText(state.alertText, 0)],
          lists: [],
        }
      case 'confirm':
        return {
          total: 2,
          texts: [titleBar(state.confirmText)],
          lists: [buildList(['Yes', 'No'], CONFIRM_LIST_ID, 'confirm-list')],
        }
    }
  }

  function enqueueRender(screen: Screen): Promise<void> {
    const generation = ++renderGeneration
    renderChain = renderChain
      .then(async () => {
        if (generation !== renderGeneration) return
        state.screen = screen
        const page = pageConfig(screen)
        await bridge.rebuildPageContainer(
          new RebuildPageContainer({
            containerTotalNum: page.total,
            textObject: page.texts,
            listObject: page.lists,
          }),
        )
      })
      .catch(() => {
        // Keep the queue alive if a rebuild fails.
      })
    return renderChain
  }

  async function goToMenu(): Promise<void> {
    renderGeneration++
    state.previousScreen = 'menu'
    const generation = renderGeneration
    renderChain = renderChain
      .then(async () => {
        if (generation !== renderGeneration) return
        state.screen = 'menu'
        const page = pageConfig('menu')
        await bridge.rebuildPageContainer(
          new RebuildPageContainer({
            containerTotalNum: page.total,
            textObject: page.texts,
            listObject: page.lists,
          }),
        )
      })
      .catch(() => {
        // Keep the queue alive if a rebuild fails.
      })
    return renderChain
  }

  async function render(screen: Screen = state.screen): Promise<void> {
    await enqueueRender(screen)
  }

  async function init(): Promise<void> {
    const page = pageConfig('menu')
    const result = await bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({
        containerTotalNum: page.total,
        textObject: page.texts,
        listObject: page.lists,
      }),
    )
    state.screen = 'menu'
    if (result !== 0) {
      await render('menu')
    }
  }

  async function updateDashboard(): Promise<void> {
    if (state.screen !== 'dashboard') return
    await bridge.textContainerUpgrade(
      new TextContainerUpgrade({
        containerID: BODY_ID,
        content: state.statusText.slice(0, 2000),
      }),
    )
  }

  async function updateMatrix(text: string): Promise<void> {
    state.matrixText = text
    if (state.screen !== 'matrix') return
    await bridge.textContainerUpgrade(
      new TextContainerUpgrade({
        containerID: BODY_ID,
        content: text.slice(0, 2000),
      }),
    )
  }

  async function showMatrix(): Promise<void> {
    state.matrixText = ''
    await render('matrix')
  }

  async function showAlert(text: string, durationMs = 8_000): Promise<void> {
    state.previousScreen = state.screen === 'alert' ? state.previousScreen : state.screen
    state.alertText = text
    await render('alert')
    setTimeout(() => {
      void (state.previousScreen === 'menu' || state.previousScreen === 'alert'
        ? goToMenu()
        : render(state.previousScreen))
    }, durationMs)
  }

  function patch(partial: Partial<GlassesUiState>): void {
    state = { ...state, ...partial }
  }

  function getState(): GlassesUiState {
    return state
  }

  function menuAction(index: number): 'dashboard' | 'devices' | 'toggle' | 'scan' | 'subnet' | 'exit' | null {
    switch (index) {
      case 0:
        return 'dashboard'
      case 1:
        return 'devices'
      case 2:
        return 'toggle'
      case 3:
        return 'scan'
      case 4:
        return 'subnet'
      case 5:
        return 'exit'
      default:
        return null
    }
  }

  function subnetAction(index: number): string | 'back' | null {
    if (index === SUBNET_OPTIONS.length - 1) return 'back'
    const value = SUBNET_OPTIONS[index]
    if (value === 'Auto detect') return ''
    return value
  }

  function devicesBackIndex(): number {
    return devicesItems().length - 1
  }

  function isDevicesBack(index: number, itemName: string | undefined): boolean {
    return index === devicesBackIndex() || itemName === 'Back to Menu'
  }

  function isSubnetBack(index: number, itemName: string | undefined): boolean {
    return index === SUBNET_OPTIONS.length - 1 || itemName === 'Back to Menu'
  }

  async function showConfirm(text = 'Go to main menu?'): Promise<void> {
    state.previousScreen = state.screen === 'confirm' ? state.previousScreen : state.screen
    state.confirmText = text
    await render('confirm')
  }

  function confirmAction(index: number): boolean | null {
    if (index === 0) return true
    if (index === 1) return false
    return null
  }

  function isConfirmYes(index: number, itemName: string | undefined): boolean {
    return index === 0 || itemName === 'Yes'
  }

  function isConfirmNo(index: number, itemName: string | undefined): boolean {
    return index === 1 || itemName === 'No'
  }

  return {
    init,
    render,
    goToMenu,
    updateDashboard,
    updateMatrix,
    showMatrix,
    showAlert,
    showConfirm,
    patch,
    getState,
    menuAction,
    subnetAction,
    confirmAction,
    isDevicesBack,
    isSubnetBack,
    isConfirmYes,
    isConfirmNo,
    menuItems,
    devicesItems,
  }
}
