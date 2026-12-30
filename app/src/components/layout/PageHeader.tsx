import React from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: string
  description?: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}

export function PageHeader({
  title,
  description,
  icon,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center justify-between gap-2', className)}>
      <div
        className={cn(
          'grid min-w-0 flex-auto items-center gap-x-2',
          icon ? 'grid-cols-[1.5rem_minmax(0,1fr)]' : 'grid-cols-1',
        )}
      >
        {icon && (
          <span className="row-span-2 flex size-6 items-center justify-center text-primary [&>svg]:size-[1.125rem]">
            {icon}
          </span>
        )}
        <h1 className="min-w-0 break-words text-lg font-semibold leading-6 tracking-tight text-foreground">
          {title}
        </h1>
        {description && (
          <p title={description} className="min-w-0 truncate text-xs leading-4 text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
          {actions}
        </div>
      )}
    </div>
  )
}
