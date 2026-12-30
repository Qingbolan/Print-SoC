import { usePrinterStore } from '@/store/printer-store'
import { connectSSH, disconnectSSH } from '@/lib/printer-api'
import { accountProfile, savePassword, savedAccountConfig } from '@/lib/credentials'
import type { SSHConfig } from '@/types/printer'

const superseded = { success: false, error: 'Connection request was superseded' } as const

// The status object belongs to one request across all mounted pages. Replacing
// it on logout or a newer request invalidates both late responses and timers.
async function connect(config: SSHConfig, remember?: boolean) {
  const store = usePrinterStore.getState()
  const started = Date.now()
  let status = { type: 'connecting' as const, elapsedSeconds: 0 }
  const current = () => usePrinterStore.getState().connectionStatus === status
  store.clearConnectionSession()
  store.setConnectionStatus(status)
  const timer = setInterval(() => {
    if (!current()) return
    status = { type: 'connecting', elapsedSeconds: Math.floor((Date.now() - started) / 1000) }
    store.setConnectionStatus(status)
  }, 1000)

  try {
    const result = await connectSSH(config)
    if (!current()) return superseded
    if (!result.success) throw new Error(result.error || 'Connection failed')
    // Finish the opt-in save before exposing a connected session. Otherwise
    // background refresh and navigation can race the keychain prompt.
    let warning: string | undefined
    // The native session owns the secret for reconnects. Further calls only
    // need the account identity, even when the user opted out of storage.
    let session: SSHConfig = config.auth_type?.type === 'Password'
      ? { ...config, auth_type: { type: 'Password', password: '' } } : config
    if (remember) {
      try {
        if (config.auth_type.type === 'Password') await savePassword(config, store.savedCredentials)
        if (!current()) return superseded
        const profile = accountProfile(config, true)
        store.setSavedCredentials(profile)
        session = savedAccountConfig(profile)
      } catch (error) {
        if (!current()) return superseded
        warning = error instanceof Error ? error.message : String(error)
      }
    } else if (remember === false && store.savedCredentials) {
      store.setSavedCredentials({ ...store.savedCredentials, rememberMe: false })
    }
    store.setConnectedSession(session)
    return { success: true, message: result.data || 'Connected successfully', warning } as const
  } catch (error) {
    if (!current()) return superseded
    const message = error instanceof Error ? error.message : 'Connection failed'
    store.setConnectionStatus({ type: 'error', message, lastAttempt: new Date() })
    return { success: false, error: message } as const
  } finally {
    clearInterval(timer)
  }
}

async function disconnect() {
  const store = usePrinterStore.getState()
  store.clearConnectionSession()
  const status = usePrinterStore.getState().connectionStatus
  try {
    const result = await disconnectSSH()
    if (usePrinterStore.getState().connectionStatus !== status) return superseded
    if (!result.success) throw new Error(result.error || 'Failed to disconnect')
    return { success: true } as const
  } catch (error) {
    if (usePrinterStore.getState().connectionStatus !== status) return superseded
    const message = error instanceof Error ? error.message : 'Failed to disconnect'
    store.setConnectionStatus({ type: 'error', message, lastAttempt: new Date() })
    return { success: false, error: message } as const
  }
}

export function useSSHConnection() {
  const isConnecting = usePrinterStore(state => state.connectionStatus.type === 'connecting')
  return { connect, disconnect, isConnecting }
}
