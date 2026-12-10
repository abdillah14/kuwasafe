import type { ReactNode } from 'react';

export interface BadgeProps {
  tone?: 'info' | 'success' | 'danger';
  children?: ReactNode;
}

export function Badge({ tone = 'info', children }: BadgeProps) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
