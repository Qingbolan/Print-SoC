import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageScaffoldProps {
  header: ReactNode
  metrics?: ReactNode
  navigation?: ReactNode
  children: ReactNode
  contentClassName?: string
  contentInnerClassName?: string
  contentWidth?: 'full' | 'wide' | 'reading' | 'form'
}

const contentWidthClasses = {
  full: '',
  wide: '',
  reading: '',
  form: '',
}

export function PageScaffold({
  header,
  metrics,
  navigation,
  children,
  contentClassName,
  contentInnerClassName,
  contentWidth = 'full',
}: PageScaffoldProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="workspace-toolbar shrink-0 border-b border-hairline p-3 sm:px-4">
        {header}
        {metrics && <div className="mt-3">{metrics}</div>}
        {navigation && <div className="mt-3">{navigation}</div>}
      </header>
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto p-3 sm:p-4',
          contentClassName,
        )}
      >
        <div
          className={cn(
            'w-full',
            contentWidthClasses[contentWidth],
            contentInnerClassName,
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
}
