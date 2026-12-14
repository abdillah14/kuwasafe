import { redactSecrets } from './redact.js';
import type { Finding, ScanContext, Scanner, ScannerOutput, ScannerReport } from './types.js';

export type ScanEvent =
  | { type: 'scanner-start'; scanner: string }
  | { type: 'scanner-end'; scanner: string; report: ScannerReport };

export interface RunScannersOptions {
  scanners: readonly Scanner[];
  context: ScanContext;
  onEvent?: (event: ScanEvent) => void;
  /** Scanners that run at the same time. Default 3. */
  concurrency?: number;
}

function emptyOutput(): ScannerOutput {
  return { findings: [], notes: [] };
}

/**
 * Runs scanners with failure isolation: a scanner that throws is reported as `failed` with a redacted
 * message and the others still run. Cancellation is honoured between scanners and passed to each scanner
 * through `context.signal`.
 */
export async function runScanners(
  options: RunScannersOptions,
): Promise<{ reports: ScannerReport[]; findings: Finding[] }> {
  const { scanners, context } = options;
  const reports = new Array<ScannerReport | undefined>(scanners.length).fill(undefined);
  const findingsByScanner = new Array<Finding[]>(scanners.length).fill([]);
  const now = context.now ?? (() => new Date());
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      const scanner = scanners[index];
      if (!scanner) return;
      const started = now().getTime();
      options.onEvent?.({ type: 'scanner-start', scanner: scanner.id });
      let report: ScannerReport;
      if (context.signal?.aborted) {
        report = {
          id: scanner.id,
          title: scanner.title,
          status: 'cancelled',
          durationMs: 0,
          findingCount: 0,
          notes: [],
          intelligence: [],
          stats: {},
        };
      } else {
        let output = emptyOutput();
        let status: ScannerReport['status'] = 'completed';
        let error: string | undefined;
        try {
          output = await scanner.run(context);
          if (context.signal?.aborted) status = 'cancelled';
        } catch (caught) {
          status = context.signal?.aborted ? 'cancelled' : 'failed';
          error = redactSecrets((caught as Error).message ?? String(caught));
        }
        findingsByScanner[index] = output.findings;
        report = {
          id: scanner.id,
          title: scanner.title,
          status,
          durationMs: now().getTime() - started,
          findingCount: output.findings.length,
          notes: output.notes,
          intelligence: output.intelligence ?? [],
          stats: output.stats ?? {},
          ...(error ? { error } : {}),
        };
      }
      reports[index] = report;
      options.onEvent?.({ type: 'scanner-end', scanner: scanner.id, report });
    }
  };

  const workers = Math.max(1, Math.min(options.concurrency ?? 3, scanners.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return {
    reports: reports.filter((report): report is ScannerReport => report !== undefined),
    findings: findingsByScanner.flat(),
  };
}
