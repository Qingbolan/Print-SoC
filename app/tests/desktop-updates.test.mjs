import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/lib/desktop-updates.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}}).outputText
const mac = { name: 'Print_at_SoC_macos_aarch64.app.tar.gz', size: 12 }
const release = { tag_name: 'v1.10.1', assets: [mac], draft: false, prerelease: false }
function setup(options = {}, response = release) {
  const exports = {}
  const storage = new Map()
  let calls = 0
  const policy = { enabled: true, platform: 'macos', arch: 'aarch64', printerVersion: null,
    lastChecked: 0, latest: null, ...options }
  vm.runInNewContext(code, {
    exports, AbortController, setTimeout, clearTimeout,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    require(id) {
      if (id.endsWith('package.json')) return { version: '1.9.7' }
      return { safeInvoke: async () => ({ success: true, data: policy }) }
    },
    fetch: async () => {
      calls++
      return { ok: Boolean(response), json: async () => response }
    },
  })
  return { ...exports, calls: () => calls }
}

test('stable releases use numeric Tide ordering and require a matching desktop download', async () => {
  const api = setup()
  assert.equal(api.newer('1.10.0', '1.9.9'), true)
  assert.equal(api.newer('1.10.0', '1.10.0'), false)
  assert.equal(api.newer('0.375.4', '1.0.0'), false)
  for (const invalid of [{draft:true}, {prerelease:true}, {assets:[]}, {tag_name:'v1.10.0/other'}]) {
    const result = await setup({}, {...release, ...invalid}).checkDesktopUpdate()
    assert.ok(result.error)
    assert.equal(result.available, undefined)
  }
})

test('concurrent launches, daily cache, manual check, CLI result and opt-out', async () => {
  const api = setup({printerVersion:''})
  const [first] = await Promise.all([api.checkDesktopUpdate(),api.checkDesktopUpdate()])
  assert.equal(first.available, '1.10.1')
  assert.equal(first.printerUpdate, true)
  await api.checkDesktopUpdate()
  assert.equal(api.calls(), 1)
  await api.checkDesktopUpdate(true)
  assert.equal(api.calls(), 2)
  const cli = setup({lastChecked: Date.now()/1000, latest:'1.11.0'})
  assert.equal((await cli.checkDesktopUpdate()).available, '1.11.0')
  assert.equal(cli.calls(), 0)
  const off = setup({enabled:false})
  await off.checkDesktopUpdate()
  assert.equal(off.calls(), 0)
  await off.checkDesktopUpdate(true)
  assert.equal(off.calls(), 1)
})

test('offline checks back off and still detect older printer services', async () => {
  const api = setup({printerVersion:'1.0.0'}, null)
  const status = await api.checkDesktopUpdate()
  assert.ok(status.error)
  assert.equal(status.printerUpdate, true)
  assert.equal((await api.checkDesktopUpdate()).checked, false)
  assert.equal(api.calls(), 1)
})
