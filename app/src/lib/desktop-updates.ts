import { version } from '../../package.json'
import { safeInvoke } from './tauri-utils'

type Policy = {
  enabled: boolean
  managed: boolean
  platform: string
  arch: string
  lastChecked: number
  latest: string | null
  printerVersion: string | null
}

export type UpdateStatus = {
  available?: string
  managed: boolean
  printerUpdate: boolean
  enabled: boolean
  checked: boolean
  error?: string
}

const repo = 'Qingbolan/Print-SoC'
const endpoint = `https://api.github.com/repos/${repo}/releases/latest`
const cacheKey = 'desktop-release-check'
const day = 86400000

function coordinate(value: string) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw new Error('Invalid release version')
  const parts = value.split('.').map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid release version')
  return parts
}

export function newer(candidate: string, installed: string) {
  const a = coordinate(candidate)
  const b = coordinate(installed)
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0
}

export function releaseVersion(release: { tag_name: string, draft: boolean, prerelease: boolean, assets: {name: string, size: number}[] }, policy: Policy) {
  const asset = ({
    macos_aarch64: 'Print_at_SoC_macos_aarch64.app.tar.gz',
    macos_x86_64: 'Print_at_SoC_macos_x86_64.app.tar.gz',
    windows_x86_64: 'Print_at_SoC_windows_x86_64_setup.exe',
    linux_x86_64: 'Print_at_SoC_linux_x86_64.AppImage',
  } as Record<string, string>)[`${policy.platform}_${policy.arch}`]
  if (release.draft !== false || release.prerelease !== false || !release.tag_name.startsWith('v') ||
      !asset || !release.assets.some(item => item.name === asset && item.size > 0)) {
    throw new Error('Stable release unavailable for this computer')
  }
  const latest = release.tag_name.slice(1)
  coordinate(latest)
  return latest
}

export async function openRelease(latest: string) {
  coordinate(latest)
  const { open } = await import('@tauri-apps/plugin-shell')
  await open(`https://github.com/${repo}/releases/tag/v${latest}`)
}

function cached(policy: Policy, now: number) {
  const cli = { time: policy.lastChecked * 1000, latest: policy.latest }
  let entry = cli
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || 'null')
    if (saved?.time > cli.time && saved.time <= now) entry = saved
  } catch { /* Storage can be disabled by the host. */ }
  return entry.time > 0 && entry.time <= now && now - entry.time < day ? entry : null
}

function remember(time: number, latest: string | null) {
  try { localStorage.setItem(cacheKey, JSON.stringify({time, latest})) } catch { /* Allow manual checks. */ }
}

async function check(manual: boolean): Promise<UpdateStatus> {
  const result = await safeInvoke<Policy>('desktop_update_policy')
  if (!result.success || !result.data) throw new Error(result.error || 'Update settings unavailable')
  const policy = result.data
  const status: UpdateStatus = {
    managed: policy.managed, enabled: policy.enabled, checked: false,
    printerUpdate: policy.printerVersion === '' || Boolean(policy.printerVersion && newer(version, policy.printerVersion)),
  }
  if (!manual && !policy.enabled) return status
  const now = Date.now()
  const previous = manual ? null : cached(policy, now)
  if (previous && !previous.latest) return status
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    let latest = previous?.latest
    if (!latest) {
      remember(now, null)
      const response = await fetch(endpoint, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
      if (!response.ok) throw new Error('Release request failed')
      latest = releaseVersion(await response.json(), policy)
      remember(now, latest)
    }
    return { ...status, checked: true, available: newer(latest, version) ? latest : undefined }
  } catch {
    return { ...status, error: 'Could not check for updates. Try again later.' }
  } finally {
    clearTimeout(timer)
  }
}

let pending: Promise<UpdateStatus> | undefined
export function checkDesktopUpdate(manual = false) {
  return pending ??= check(manual).finally(() => { pending = undefined })
}
