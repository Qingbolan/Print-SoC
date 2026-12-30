import { DesktopUpdateNotice } from '@/components/DesktopUpdates'
import { Toaster } from '@/components/ui/sonner'
import type { ReactNode } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { NetworkCheckProvider } from '@/components/providers/NetworkCheckProvider'
import { I18nProvider } from '@/lib/i18n'
import { ThemeProvider } from '@/lib/theme-context'

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <NetworkCheckProvider>
      <BrowserRouter>
        <ThemeProvider>
          <I18nProvider>
            {children}
            <Toaster closeButton />
            <DesktopUpdateNotice />
          </I18nProvider>
        </ThemeProvider>
      </BrowserRouter>
    </NetworkCheckProvider>
  )
}
