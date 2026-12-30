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
    <div className={cn(
      'flex h-full min-h-0 flex-col',
      (metrics || navigation) && '[@media(max-height:36rem)]:block [@media(max-height:36rem)]:overflow-y-auto',
    )}>
      <header className="workspace-toolbar shrink-0">
        <div className="workspace-inset py-3">{header}</div>
        {(metrics || navigation) && (
          <div className="workspace-inset flex flex-wrap items-center justify-between gap-3 border-t border-hairline py-3">
            {metrics}
            {navigation}
          </div>
        )}
      </header>
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto p-[var(--workspace-gutter)]',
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
