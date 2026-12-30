import { isTauriAvailable, safeInvoke } from '@/lib/tauri-utils'
import type { SavedCredentials } from '@/store/printer-store'
import type { SSHConfig } from '@/types/printer'

export function savedAccountConfig(account: SavedCredentials): SSHConfig {
  return {
    host: account.host || `${account.serverType}.comp.nus.edu.sg`,
    port: account.port || 22,
    username: account.username,
    auth_type: { type: 'StoredPassword' },
  }
}

type Identity = Pick<SSHConfig, 'host' | 'port' | 'username'>

export function sameIdentity(a: Identity | null, b: Identity | null) {
  return a?.host.toLowerCase() === b?.host.toLowerCase() && a?.port === b?.port && a?.username === b?.username
}

export function accountProfile(config: SSHConfig, passwordSaved?: boolean): SavedCredentials {
  return {
    serverType: config.host.toLowerCase().startsWith('stf.') ? 'stf' : 'stu',
    host: config.host, port: config.port, username: config.username,
    rememberMe: true, passwordSaved,
  }
}

export async function deleteSavedPassword(account: SavedCredentials): Promise<void> {
  const result = await safeInvoke<boolean>('credential_delete', { config: savedAccountConfig(account) })
  if (!result.success) throw new Error(result.error || 'Could not delete saved password')
}

export async function savePassword(config: SSHConfig, previous?: SavedCredentials | null): Promise<void> {
  const result = await safeInvoke<boolean>('credential_save', { config, previousConfig: previous ? savedAccountConfig(previous) : null })
  if (!result.success || result.data !== true) throw new Error(result.error || 'Could not save password')
}

export async function restoreSharedAccount() {
  if (!isTauriAvailable()) return
  const { usePrinterStore } = await import('@/store/printer-store')
  const state = usePrinterStore.getState()
  const legacy = state.accountMigrated ? null : state.savedCredentials
  const result = await safeInvoke<SSHConfig | null>('account_current', { legacyFrontend: legacy ? savedAccountConfig(legacy) : null })
  if (!result.success) throw new Error(result.error || 'Cannot load shared account')
  const config = result.data
  const previous = state.savedCredentials ? savedAccountConfig(state.savedCredentials) : null
  const current = usePrinterStore.getState()
  // A focus refresh can race a keychain prompt, account switch or logout.
  if (current.savedCredentials !== state.savedCredentials) return
  if (state.accountMigrated && !sameIdentity(previous, config ?? null) && current.sshConfig && sameIdentity(current.sshConfig, previous)) {
    current.clearConnectionSession()
    await safeInvoke('ssh_disconnect')
  }
  if (usePrinterStore.getState().savedCredentials !== state.savedCredentials) return
  // Identity alone does not establish whether the credential is readable.
  // Defer the keychain prompt until the user chooses Connect.
  const verified = sameIdentity(previous, config ?? null) ? state.savedCredentials?.passwordSaved : undefined
  current.setSharedAccount(config ? accountProfile(config, verified) : null)
}
