import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { checkDesktopUpdate, openRelease, type UpdateStatus } from '@/lib/desktop-updates'
import { isTauriAvailable } from '@/lib/tauri-utils'

function download(latest: string) {
  void openRelease(latest).catch(() => toast.error('Could not open GitHub Releases'))
}

const cliHint = 'Quit the app and run print-soc self update in Terminal.'
const printerHint = 'Update the system printer to use the new print service. Finish pending jobs first.'

export function DesktopUpdateNotice() {
  useEffect(() => {
    if (!isTauriAvailable() || import.meta.env.DEV) return
    let active = true
    const inspect = () => {
      void checkDesktopUpdate().then(({ available, managed, printerUpdate, enabled }) => {
        if (!active || !enabled) return
        if (available) {
          toast.info(`Print@SoC ${available} is available`, {
            id: 'desktop-update', duration: 15000,
            description: managed ? cliHint : 'Download the installer for your computer.',
            action: { label: 'View release', onClick: () => download(available) },
          })
        } else if (printerUpdate) {
          toast.info('Print service update available', {
            id: 'printer-update', description: 'Use Settings → Advanced → Update system printer after signing in.',
            duration: 15000,
          })
        }
      }).catch(() => { /* Offline startup must never block login. */ })
    }
    inspect()
    const timer = setInterval(inspect, 86400000)
    return () => { active = false; clearInterval(timer) }
  }, [])
  return null
}

export function DesktopUpdates({ status, refresh }: { status?: UpdateStatus, refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    try { await refresh() } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-sm text-muted-foreground">
        {busy ? 'Checking for updates…' : status?.error || (status?.available
          ? `Version ${status.available} is available. ${status.managed ? cliHint : ''}`
          : status?.checked ? 'No newer release found.' : status?.enabled === false
            ? 'Automatic checks are off.' : 'Checks for updates daily.')}
      </p>
      <div className="flex gap-2">
        {status?.available && <Button size="sm" onClick={() => download(status.available!)}>View release</Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}>Check for updates</Button>
      </div>
    </div>
  )
}
export { printerHint }
