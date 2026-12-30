import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
const require = createRequire(import.meta.url)
function setup() {
  const exports = {}
  let persistence
  const source = readFileSync(new URL('../src/store/printer-store.ts', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports,
    require(name) {
      if (name === 'zustand') return require(name)
      if (name === 'zustand/middleware') return { persist: (config, options) => { persistence = options; return config } }
      if (name === '@/data/printers') return { DEFAULT_PRINTER_QUEUE: 'psts', PRINTERS: [], groupPrinters: () => [], normalizePrintQueueName: value => value }
      throw new Error(name)
    },
  })
  return { store: exports.usePrinterStore, persistence }
}
test('migration clears browser identity but retains the explicit auto-login preference', () => {
  const {store, persistence} = setup()
  const account = {username:'frontend-user',serverType:'stu',rememberMe:false,passwordSaved:true}
  store.getState().setSavedCredentials(account)
  assert.equal(persistence.partialize(store.getState()).savedCredentials.username, 'frontend-user')
  store.getState().setSharedAccount({...account, rememberMe:true})
  assert.equal(store.getState().savedCredentials.rememberMe, false)
  const saved = persistence.partialize(store.getState())
  assert.equal(saved.savedCredentials, null)
  assert.equal(saved.accountAutoLogin, false)
  assert.equal(JSON.stringify(saved).includes('frontend-user'), false)
  const reloaded = persistence.merge(saved, store.getState())
  assert.equal(reloaded.accountAutoLogin, false)
  store.getState().logout()
  store.getState().setSharedAccount({...account, rememberMe:true})
  assert.equal(store.getState().savedCredentials.rememberMe, false)
})
test('existing frontend opt-out survives the first native identity migration', () => {
  const {store,persistence} = setup()
  const migrated = persistence.merge({savedCredentials:{username:'frontend-user',serverType:'stu',rememberMe:false,passwordSaved:true}}, store.getState())
  assert.equal(migrated.accountAutoLogin, false)
  assert.equal(migrated.savedCredentials.username, 'frontend-user')
})

function credentials(store, invoke) {
  const exports = {}
  const source = readFileSync(new URL('../src/lib/credentials.ts', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  } }).outputText, {
    exports, Error,
    require(id) {
      if (id === '@/lib/tauri-utils') return { safeInvoke: invoke, isTauriAvailable: () => true }
      if (id === '@/store/printer-store') return { usePrinterStore: store }
      throw new Error(id)
    },
  })
  return exports
}

function loadHook(name, store, api, timers = {}) {
  const exports = {}
  const source = readFileSync(new URL('../src/hooks/' + name + '.ts', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, {
    exports, Error, ...timers,
    require(id) {
      if (id === '@/store/printer-store') return { usePrinterStore: Object.assign(
        selector => selector(store.getState()), { getState: store.getState }) }
      if (id === '@/lib/printer-api') return api
      if (id === '@/lib/credentials') return credentials(store, api.invoke)
      if (id === '@/data/printers') return { getAvailablePrintersFromQueues: queues => queues }
      if (id === 'react') return require(id)
      throw new Error(id)
    },
  })
  return exports
}

test('late login results and timer ticks cannot undo a switch or logout', async () => {
  const { store } = setup()
  const pending = []
  const timers = new Set()
  const { useSSHConnection } = loadHook('useSSHConnection', store, {
    connectSSH: () => new Promise(resolve => pending.push(resolve)),
    disconnectSSH: async () => ({ success: true }),
  }, {
    setInterval: fn => { timers.add(fn); return fn },
    clearInterval: fn => timers.delete(fn),
  })
  const { connect, disconnect } = useSSHConnection()
  const first = connect({ username: 'first' })
  const second = connect({ username: 'second' })
  pending[1]({ success: true })
  await second
  for (const tick of timers) tick()
  pending[0]({ success: false })
  await first
  assert.equal(store.getState().connectionStatus.type, 'connected')
  assert.equal(store.getState().sshConfig.username, 'second')
  const third = connect({ username: 'third' })
  await disconnect()
  pending[2]({ success: true })
  assert.equal((await third).success, false)
  assert.equal(store.getState().connectionStatus.type, 'disconnected')
  assert.equal(store.getState().sshConfig, null)
  assert.equal(timers.size, 0)
})

const settle = () => new Promise(resolve => setImmediate(resolve))

const loginConfig = {
  host: 'stf.comp.nus.edu.sg', port: 2222, username: 'fixture',
  auth_type: { type: 'Password', password: 'test-only-value' },
}

function loginFixture(invoke, success = true) {
  const { store, persistence } = setup()
  store.getState().setSharedAccount(null)
  const { useSSHConnection } = loadHook('useSSHConnection', store, {
    connectSSH: async () => ({ success }), invoke,
  }, { setInterval, clearInterval })
  return { store, persistence, ...useSSHConnection() }
}

test('save finishes before connection publication and reload reuses the same endpoint without a plaintext secret', async () => {
  let shared
  let saves = 0
  const invoke = async (cmd, args) => {
    if (cmd === 'account_current') return { success: true, data: shared }
    assert.equal(cmd, 'credential_save')
    assert.equal(store.getState().connectionStatus.type, 'connecting')
    assert.equal(args.previousConfig, null)
    assert.equal(args.config.auth_type.password, loginConfig.auth_type.password)
    shared = { ...args.config, auth_type: { type: 'StoredPassword' } }
    saves++
    return { success: true, data: true }
  }
  const { connect, store, persistence } = loginFixture(invoke)
  const result = await connect(loginConfig, true)
  assert.equal(result.warning, undefined)
  assert.equal(store.getState().sshConfig.auth_type.type, 'StoredPassword')
  assert.equal(store.getState().savedCredentials.passwordSaved, true)
  const persisted = persistence.partialize(store.getState())
  assert.equal(JSON.stringify(persisted).includes(loginConfig.auth_type.password), false)
  const next = loginFixture(invoke)
  next.store.setState(persistence.merge(persisted, next.store.getState()))
  const api = credentials(next.store, invoke)
  await api.restoreSharedAccount()
  const profile = next.store.getState().savedCredentials
  assert.equal(profile.passwordSaved, undefined)
  assert.equal(profile.rememberMe, true)
  const restored = api.savedAccountConfig(profile)
  assert.equal(JSON.stringify(restored), JSON.stringify(shared))
  assert.equal((await next.connect(restored, true)).success, true)
  assert.equal(next.store.getState().savedCredentials.passwordSaved, true)
  assert.equal(saves, 1)
})

test('failed SSH, opt-out and failed keychain writes never publish a new saved password', async () => {
  let writes = 0
  const invoke = async () => { writes++; return { success: false, error: 'locked' } }
  const failed = loginFixture(invoke, false)
  assert.equal((await failed.connect(loginConfig, true)).success, false)
  const { store, connect } = loginFixture(invoke)
  await connect(loginConfig, false)
  assert.equal(writes, 0)
  assert.equal(store.getState().savedCredentials, null)
  const result = await connect(loginConfig, true)
  assert.equal(writes, 1)
  assert.equal(result.success, true)
  assert.equal(result.warning, 'locked')
  assert.equal(store.getState().savedCredentials, null)
  assert.equal(JSON.stringify(store.getState()).includes(loginConfig.auth_type.password), false)
})

test('a stale account refresh cannot overwrite a completed password replacement', async () => {
  let finish
  const { store, connect } = loginFixture(async () => ({ success: true, data: true }))
  const api = credentials(store, () => new Promise(resolve => { finish = resolve }))
  const pending = api.restoreSharedAccount()
  await settle()
  await connect(loginConfig, true)
  finish({ success: true, data: null })
  await pending
  assert.equal(store.getState().savedCredentials.port, 2222)
  assert.equal(store.getState().sshConfig.username, 'fixture')
})
