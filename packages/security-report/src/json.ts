import type { ScanResult } from '@kuwasafe/security-core';

/** Machine-readable report. Findings already have secrets redacted. */
export function renderSecurityJson(result: ScanResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}
