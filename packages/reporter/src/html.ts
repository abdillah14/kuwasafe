import {
  formatDuration,
  type CoverageMetric,
  type TestCaseResult,
  type TestFileResult,
} from '@kuwasafe/core';
import { describeFailure, entryFromRun, METRIC_NAMES, type HistoryEntry } from '@kuwasafe/coverage';
import { STYLE, SCRIPT } from './html-assets.js';
import {
  cleanText,
  donut,
  escapeHtml,
  gauge,
  hbars,
  legend,
  lineChart,
  stackedBars,
  type Tone,
} from './html-charts.js';
import { formatPercent, signed, type KuwasafeReport } from './types.js';

export { escapeHtml } from './html-charts.js';

const MAX_MESSAGE = 6000;
const HISTORY_ROWS = 15;
const HISTORY_CHART_RUNS = 40;

function pctTone(pct: number): 'ok' | 'warn' | 'bad' {
  return pct >= 80 ? 'ok' : pct >= 50 ? 'warn' : 'bad';
}

function statusIcon(status: string): string {
  switch (status) {
    case 'passed':
      return '<span class="s ok" title="passed">✔</span>';
    case 'failed':
      return '<span class="s bad" title="failed">✖</span>';
    case 'todo':
      return '<span class="s info" title="todo">☐</span>';
    default:
      return '<span class="s warn" title="skipped">○</span>';
  }
}

function card(value: string | number, label: string, tone = '', detail = ''): string {
  return `<div class="card"><div class="n ${tone}">${escapeHtml(String(value))}</div><div class="l">${escapeHtml(label)}</div>${detail ? `<div class="d muted">${detail}</div>` : ''}</div>`;
}

function bar(metric: CoverageMetric): string {
  const width = Math.max(0, Math.min(100, metric.pct));
  return `<span class="bar"><i style="width:${width}%;background:var(--${pctTone(metric.pct)})"></i></span>${escapeHtml(formatPercent(metric.pct))}`;
}

function short(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function message(text: string): string {
  return escapeHtml(short(cleanText(text).trim(), MAX_MESSAGE));
}

/** `+3`, `-0.5 s` style delta text with a tone: lower is better when `lowerIsBetter`. */
function deltaChip(
  label: string,
  delta: number,
  format: (value: number) => string,
  lowerIsBetter: boolean,
): string {
  if (delta === 0) return `<span class="chip">${escapeHtml(label)}: no change</span>`;
  const good = lowerIsBetter ? delta < 0 : delta > 0;
  return `<span class="chip ${good ? 'ok' : 'bad'}">${escapeHtml(label)}: ${escapeHtml(delta > 0 ? '+' : '−')}${escapeHtml(format(Math.abs(delta)))}</span>`;
}

// --- history -------------------------------------------------------------------------------------------------

/** History including the current run (the CLI appends it before reporting, but other callers may not). */
function historyWithCurrent(report: KuwasafeReport): HistoryEntry[] {
  const entries = [...(report.history ?? [])];
  if (entries[entries.length - 1]?.timestamp !== report.run.startedAt) {
    entries.push(entryFromRun(report.run));
  }
  return entries;
}

interface FailureTrend {
  fresh: string[];
  fixed: string[];
  recurring: Array<{ name: string; runs: number }>;
}

function failureTrend(entries: HistoryEntry[]): FailureTrend | undefined {
  const latest = entries[entries.length - 1];
  const previous = entries[entries.length - 2];
  if (!latest || !previous) return undefined;
  const current = new Set(latest.failedTests ?? []);
  const before = new Set(previous.failedTests ?? []);
  const counts = new Map<string, number>();
  for (const entry of entries.slice(-10)) {
    for (const name of new Set(entry.failedTests ?? []))
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return {
    fresh: [...current].filter((name) => !before.has(name)),
    fixed: [...before].filter((name) => !current.has(name)),
    recurring: [...counts]
      .filter(([, runs]) => runs >= 2)
      .map(([name, runs]) => ({ name, runs }))
      .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))
      .slice(0, 10),
  };
}

function when(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? timestamp
    : date.toISOString().replace('T', ' ').slice(0, 16);
}

function historySection(report: KuwasafeReport, entries: HistoryEntry[]): string {
  if (entries.length < 2) {
    return `<section id="history"><h2>Execution history</h2><div class="panel empty">The history builds up as you run tests: run <span class="mono">kuwasafe test</span> again to see trends here.${report.history === undefined ? ' (History is recorded when <span class="mono">reporting.history</span> is enabled.)' : ''}</div></section>`;
  }
  const recent = entries.slice(-HISTORY_CHART_RUNS);
  const results = stackedBars(
    recent.map((entry) => ({
      title: `${when(entry.timestamp)} — ${entry.tests.passed} passed, ${entry.tests.failed} failed, ${entry.tests.skipped} skipped`,
      parts: [
        { value: entry.tests.passed, tone: 'ok' },
        { value: entry.tests.skipped, tone: 'warn' },
        { value: entry.tests.failed, tone: 'bad' },
      ],
    })),
    { label: 'Test results per run' },
  );
  const durations = stackedBars(
    recent.map((entry) => ({
      title: `${when(entry.timestamp)} — ${formatDuration(entry.durationMs)}${entry.success ? '' : ' (failed run)'}`,
      parts: [{ value: entry.durationMs, tone: entry.success ? 'info' : 'bad' }],
    })),
    { label: 'Duration per run', height: 90 },
  );
  const withCoverage = recent.filter((entry) => entry.coverage);
  const coverageChart = lineChart(
    [
      {
        tone: 'info',
        name: 'Lines',
        points: withCoverage.map((entry) => ({
          value: entry.coverage?.lines ?? 0,
          title: `${when(entry.timestamp)} — lines ${formatPercent(entry.coverage?.lines ?? 0)}`,
        })),
      },
      {
        tone: 'warn',
        name: 'Branches',
        points: withCoverage.map((entry) => ({
          value: entry.coverage?.branches ?? 0,
          title: `${when(entry.timestamp)} — branches ${formatPercent(entry.coverage?.branches ?? 0)}`,
        })),
      },
    ],
    { label: 'Coverage over time' },
  );
  const range = `${when(recent[0]?.timestamp ?? '')} → ${when(recent[recent.length - 1]?.timestamp ?? '')}`;

  const trend = failureTrend(entries);
  const knowsFailures = entries
    .slice(-2)
    .every((entry) => entry.failedTests !== undefined || entry.tests.failed === 0);
  let failureBlock = '';
  if (trend && knowsFailures) {
    const list = (title: string, names: string[], tone: string): string =>
      names.length === 0
        ? ''
        : `<h3 class="${tone}">${escapeHtml(title)} (${names.length})</h3><ul>${names
            .slice(0, 10)
            .map((name) => `<li class="mono">${escapeHtml(short(name, 200))}</li>`)
            .join('')}</ul>`;
    const recurring =
      trend.recurring.length === 0
        ? ''
        : `<h3 class="warn">Recurring failures (last ${Math.min(10, entries.length)} runs)</h3><ul>${trend.recurring
            .map(
              (item) =>
                `<li><span class="mono">${escapeHtml(short(item.name, 200))}</span> <span class="muted">— failed in ${item.runs} runs</span></li>`,
            )
            .join('')}</ul>`;
    const body = [
      list('New failures', trend.fresh, 'bad'),
      list('Fixed since the previous run', trend.fixed, 'ok'),
      recurring,
    ].join('');
    if (body) failureBlock = `<div class="panel" style="margin-top:16px">${body}</div>`;
  }

  const rows = [...entries]
    .slice(-HISTORY_ROWS)
    .reverse()
    .map((entry) => {
      const tone = entry.success ? 'ok' : 'bad';
      return `<tr><td class="num">${escapeHtml(when(entry.timestamp))}</td><td class="${tone}">${entry.success ? '✔ passed' : '✖ failed'}</td><td class="num">${entry.tests.total}</td><td class="num ${entry.tests.failed > 0 ? 'bad' : ''}">${entry.tests.failed}</td><td class="num">${escapeHtml(formatDuration(entry.durationMs))}</td><td class="num">${entry.coverage ? escapeHtml(formatPercent(entry.coverage.lines)) : '–'}</td><td class="num">${entry.coverage ? escapeHtml(formatPercent(entry.coverage.branches)) : '–'}</td></tr>`;
    })
    .join('');

  return `<section id="history"><h2>Execution history</h2>
<p class="muted">${entries.length} recorded run${entries.length === 1 ? '' : 's'} · ${escapeHtml(range)}</p>
<div class="grid2">
<div class="panel"><h3>Tests per run</h3>${results}${legend([
    { tone: 'ok', label: 'passed' },
    { tone: 'warn', label: 'skipped / todo' },
    { tone: 'bad', label: 'failed' },
  ])}</div>
<div class="panel"><h3>Duration per run</h3>${durations}${legend([
    { tone: 'info', label: 'passed run' },
    { tone: 'bad', label: 'failed run' },
  ])}</div>
${
  coverageChart
    ? `<div class="panel"><h3>Coverage over time</h3>${coverageChart}${legend([
        { tone: 'info', label: 'lines' },
        { tone: 'warn', label: 'branches' },
      ])}</div>`
    : ''
}
</div>${failureBlock}
<h3 style="margin-top:20px">Recent runs</h3>
<div class="table-wrap"><table><thead><tr><th>When (UTC)</th><th>Result</th><th>Tests</th><th>Failed</th><th>Duration</th><th>Lines</th><th>Branches</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

// --- sections ------------------------------------------------------------------------------------------------

interface FailedTest {
  file: string;
  test: TestCaseResult;
}

function failedTestsOf(files: TestFileResult[]): FailedTest[] {
  return files.flatMap((file) =>
    file.tests
      .filter((test) => test.status === 'failed')
      .map((test) => ({ file: file.path, test })),
  );
}

function failuresSection(report: KuwasafeReport): string {
  const { files } = report.run;
  const failed = failedTestsOf(files);
  const brokenFiles = files.filter((file) => file.status === 'failed' && file.tests.length === 0);
  const total = failed.length + brokenFiles.length;
  if (total === 0) {
    return `<section id="failures"><h2>Failures</h2><div class="good">✔ No failing tests in this run.</div></section>`;
  }
  const testCards = failed.map(({ file, test }, index) => {
    const text = test.failureMessages.join('\n\n');
    const headline =
      cleanText(text)
        .split('\n')
        .find((line) => line.trim().length > 0) ?? '';
    return `<details class="fail-card"${index < 5 ? ' open' : ''}><summary>${statusIcon('failed')}<span class="name">${escapeHtml(test.fullName)}</span><span class="dur">${escapeHtml(formatDuration(test.durationMs))}</span><span class="where mono">${escapeHtml(file)}${headline ? ` — ${escapeHtml(short(headline.trim(), 140))}` : ''}</span></summary><pre>${message(text) || 'No failure message was reported.'}</pre></details>`;
  });
  const fileCards = brokenFiles.map(
    (file) =>
      `<details class="fail-card" open><summary>${statusIcon('failed')}<span class="name">Test file could not run</span><span class="where mono">${escapeHtml(file.path)}</span></summary><pre>${message(file.errorMessage ?? 'The runner reported a failure without a message.')}</pre></details>`,
  );
  return `<section id="failures"><h2>Failures <span class="chip bad">${total}</span></h2>${[...fileCards, ...testCards].join('\n')}</section>`;
}

function overviewSection(report: KuwasafeReport, entries: HistoryEntry[]): string {
  const { run } = report;
  const { stats } = run;
  const executed = stats.passed + stats.failed;
  const passRate = executed > 0 ? (stats.passed / executed) * 100 : undefined;
  const skippedTotal = stats.skipped + stats.todo;
  const chart = donut(
    [
      { value: stats.passed, tone: 'ok', label: 'passed' },
      { value: stats.failed, tone: 'bad', label: 'failed' },
      { value: stats.skipped, tone: 'warn', label: 'skipped' },
      { value: stats.todo, tone: 'info', label: 'todo' },
    ],
    {
      label: 'Test results',
      center: passRate === undefined ? '–' : formatPercent(Math.round(passRate * 10) / 10),
      caption: 'pass rate',
    },
  );
  const lines = run.coverage?.totals.lines;
  const cards = [
    card(stats.tests, 'tests'),
    card(stats.passed, 'passed', 'ok'),
    card(stats.failed, 'failed', stats.failed > 0 ? 'bad' : ''),
    card(skippedTotal, 'skipped / todo', skippedTotal > 0 ? 'warn' : ''),
    ...((report.flaky?.tests.length ?? 0) > 0
      ? [
          card(
            report.flaky?.tests.length ?? 0,
            'flaky',
            'warn',
            '<a href="#flaky">see flaky tests</a>',
          ),
        ]
      : []),
    card(
      stats.files,
      'files',
      '',
      stats.filesFailed > 0 ? `<span class="bad">${stats.filesFailed} failed</span>` : '',
    ),
    card(formatDuration(run.durationMs), 'duration'),
    ...(lines ? [card(formatPercent(lines.pct), 'line coverage', pctTone(lines.pct))] : []),
  ].join('');

  const allTests = run.files.flatMap((file) =>
    file.tests.map((test) => ({ file: file.path, test })),
  );
  const slowestTests = hbars(
    allTests
      .filter((item) => item.test.durationMs > 0)
      .sort((a, b) => b.test.durationMs - a.test.durationMs)
      .slice(0, 8)
      .map((item) => ({
        label: item.test.fullName,
        value: item.test.durationMs,
        display: formatDuration(item.test.durationMs),
        title: `${item.file} › ${item.test.fullName}`,
        tone: 'info' as Tone,
      })),
    'No timing data was reported.',
  );
  const slowestFiles = hbars(
    [...run.files]
      .filter((file) => file.durationMs > 0)
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 6)
      .map((file) => ({
        label: file.path,
        value: file.durationMs,
        display: formatDuration(file.durationMs),
        tone: (file.status === 'failed' ? 'bad' : 'info') as Tone,
      })),
    'No timing data was reported.',
  );

  let changes = '';
  const previous = entries[entries.length - 2];
  const latest = entries[entries.length - 1];
  if (previous && latest) {
    const chips = [
      deltaChip('tests', latest.tests.total - previous.tests.total, String, false),
      deltaChip('failed', latest.tests.failed - previous.tests.failed, String, true),
      deltaChip(
        'duration',
        latest.durationMs - previous.durationMs,
        (ms) => formatDuration(ms),
        true,
      ),
    ];
    if (latest.coverage && previous.coverage) {
      chips.push(
        deltaChip(
          'line coverage',
          Math.round((latest.coverage.lines - previous.coverage.lines) * 100) / 100,
          (value) => `${value} pts`,
          false,
        ),
      );
    }
    changes = `<h3>Since the previous run</h3><div class="chips">${chips.join('')}</div>`;
  }

  let thresholds = '';
  if (report.thresholds?.checked) {
    thresholds = report.thresholds.passed
      ? '<p class="ok"><strong>✔ Coverage thresholds met</strong></p>'
      : `<p class="bad"><strong>✖ Coverage thresholds not met</strong> <a href="#coverage">see coverage</a></p>`;
  }

  return `<section id="overview"><h2>Overview</h2>
<div class="cards">${cards}</div>
<div class="grid2">
<div class="panel"><h3>Results</h3><div class="donut-wrap">${chart}${legend([
    { tone: 'ok', label: `${stats.passed} passed` },
    { tone: 'bad', label: `${stats.failed} failed` },
    { tone: 'warn', label: `${stats.skipped} skipped` },
    { tone: 'info', label: `${stats.todo} todo` },
  ])}</div>${thresholds}${changes}</div>
<div class="panel"><h3>Slowest tests</h3>${slowestTests}<h3 style="margin-top:18px">Slowest files</h3>${slowestFiles}</div>
</div></section>`;
}

function coverageSection(report: KuwasafeReport, entries: HistoryEntry[]): string {
  const coverage = report.run.coverage;
  if (!coverage) {
    return `<section id="coverage"><h2>Coverage</h2><div class="panel empty">No coverage data in this run. Run <span class="mono">kuwasafe coverage</span> to collect it.</div></section>`;
  }
  const gauges = METRIC_NAMES.map((name) => {
    const metric = coverage.totals[name];
    return `<div class="card" style="display:flex;gap:12px;align-items:center">${gauge(
      metric.pct,
      pctTone(metric.pct),
      {
        label: `${name} coverage`,
        text: formatPercent(Math.round(metric.pct)),
      },
    )}<div><div class="n ${pctTone(metric.pct)}" style="font-size:1.2rem;font-weight:700">${escapeHtml(formatPercent(metric.pct))}</div><div class="l">${escapeHtml(name)}<br>${metric.covered} / ${metric.total}</div></div></div>`;
  }).join('');

  let thresholds = '';
  if (report.thresholds?.checked) {
    thresholds = report.thresholds.passed
      ? '<p class="ok"><strong>✔ Coverage thresholds met</strong></p>'
      : `<div class="panel" style="margin-top:12px"><p class="bad"><strong>✖ Coverage thresholds not met</strong></p><ul>${report.thresholds.failures.map((f) => `<li class="bad">${escapeHtml(describeFailure(f))}</li>`).join('')}</ul></div>`;
  }

  let trend = '';
  const withCoverage = entries.filter((entry) => entry.coverage);
  if (report.trend) {
    const cls =
      report.trend.direction === 'up' ? 'ok' : report.trend.direction === 'down' ? 'bad' : '';
    const chart = lineChart(
      [
        {
          tone: 'info',
          name: 'Lines',
          points: report.trend.series.map((value, index) => ({
            value,
            title: `run ${index + 1}: ${formatPercent(value)}`,
          })),
        },
      ],
      { label: 'Line coverage trend', height: 90 },
    );
    trend = `<div class="panel" style="margin-top:12px"><p style="margin:0 0 8px">Trend: <strong class="${cls}">lines ${escapeHtml(signed(report.trend.delta.lines))} pts</strong> over the last ${report.trend.series.length} runs${withCoverage.length > 0 ? '' : ''}</p>${chart}</div>`;
  }

  const rows = [...coverage.files]
    .sort((a, b) => a.totals.lines.pct - b.totals.lines.pct)
    .map(
      (file) =>
        `<tr data-path="${escapeHtml(file.path)}" data-lines="${file.totals.lines.pct}"><td class="mono" data-v="${escapeHtml(file.path)}">${escapeHtml(file.path)}</td><td data-v="${file.totals.lines.pct}">${bar(file.totals.lines)}</td><td data-v="${file.totals.statements.pct}">${bar(file.totals.statements)}</td><td data-v="${file.totals.functions.pct}">${bar(file.totals.functions)}</td><td data-v="${file.totals.branches.pct}">${bar(file.totals.branches)}</td></tr>`,
    )
    .join('');
  const lowest = [...coverage.files]
    .filter((file) => file.totals.lines.pct < 80)
    .sort((a, b) => a.totals.lines.pct - b.totals.lines.pct)
    .slice(0, 5);
  const attention =
    lowest.length === 0
      ? ''
      : `<div class="panel" style="margin-top:12px"><h3>Needs attention</h3>${hbars(
          lowest.map((file) => ({
            label: file.path,
            value: file.totals.lines.pct,
            display: formatPercent(file.totals.lines.pct),
            tone: pctTone(file.totals.lines.pct),
          })),
          '',
        )}</div>`;
  return `<section id="coverage"><h2>Coverage</h2>
<div class="cards">${gauges}</div>${thresholds}${trend}${attention}
<h3 style="margin-top:20px">Coverage by file</h3>
<div class="controls"><input id="cq" type="search" placeholder="Filter files…" aria-label="Filter coverage files"><label><input id="low" type="checkbox"> Only below 80% lines</label></div>
<div class="table-wrap"><table id="covtable"><thead><tr><th data-sort="text">File</th><th data-sort="num">Lines</th><th data-sort="num">Statements</th><th data-sort="num">Functions</th><th data-sort="num">Branches</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function fileSection(file: TestFileResult): string {
  const failed = file.status === 'failed';
  const tests = file.tests
    .map((test) => {
      const text = test.failureMessages.join('\n').trim();
      const flakyChip = test.flaky
        ? ` <span class="chip warn" title="failed, then passed when re-run (attempt ${test.flaky.attempts})">flaky</span>`
        : '';
      return `<li>${statusIcon(test.status)}<span>${escapeHtml(test.fullName)}${flakyChip}</span><span class="dur">${escapeHtml(formatDuration(test.durationMs))}</span>${text ? `<pre>${message(text)}</pre>` : ''}</li>`;
    })
    .join('');
  const error = file.errorMessage ? `<pre>${message(file.errorMessage)}</pre>` : '';
  const icon = statusIcon(
    file.status === 'passed' ? 'passed' : file.status === 'failed' ? 'failed' : 'skipped',
  );
  const names = short(file.tests.map((test) => test.fullName).join(' | '), 4000);
  return `<details data-file="${escapeHtml(file.path)}" data-status="${file.status}" data-duration="${Math.round(file.durationMs)}" data-tests="${file.tests.length}" data-names="${escapeHtml(names)}"${failed ? ' open' : ''}><summary>${icon}<span class="path">${escapeHtml(file.path)}</span><span class="dur">${file.tests.length} tests · ${escapeHtml(formatDuration(file.durationMs))}</span></summary>${error}<ul class="tests">${tests}</ul></details>`;
}

function testsSection(report: KuwasafeReport): string {
  const files = [...report.run.files].sort(
    (a, b) =>
      Number(b.status === 'failed') - Number(a.status === 'failed') || a.path.localeCompare(b.path),
  );
  return `<section id="tests"><h2>Test explorer</h2>
<div class="controls"><input id="q" type="search" placeholder="Filter by file or test name…" aria-label="Filter test files"><select id="status" aria-label="Status"><option value="all">All statuses</option><option value="failed">Failed</option><option value="passed">Passed</option><option value="skipped">Skipped</option></select><select id="order" aria-label="Sort"><option value="status">Failed first</option><option value="path">By path</option><option value="duration">Slowest first</option><option value="tests">Most tests</option></select><button type="button" id="expand">Expand all</button><button type="button" id="collapse">Collapse all</button></div>
<div id="files">${files.map(fileSection).join('\n')}</div></section>`;
}

function flakySection(report: KuwasafeReport): string {
  const flaky = report.flaky;
  if (!flaky || flaky.tests.length === 0) {
    return `<section id="flaky"><h2>Flaky tests</h2><div class="good">✔ No flaky tests found.</div><p class="muted">kuwasafe looks for tests that failed and then passed on a re-run (<span class="mono">kuwasafe test --rerun-failed</span>) and for tests that keep flipping between passing and failing in the recorded run history.</p></section>`;
  }
  const rows = flaky.tests
    .map((test) => {
      const confirmed = test.verdict === 'confirmed';
      const last = test.lastFailure ? when(test.lastFailure) : '–';
      return `<tr><td><div>${escapeHtml(test.name)}</div><div class="muted mono">${escapeHtml(test.file)}</div></td><td><span class="chip ${confirmed ? 'bad' : 'warn'}">${test.verdict}</span></td><td class="num">${test.failures} / ${test.observations}</td><td>${escapeHtml(test.evidence)}</td><td class="num">${escapeHtml(last)}</td></tr>`;
    })
    .join('');
  const confirmed = flaky.tests.filter((test) => test.verdict === 'confirmed').length;
  const suspected = flaky.tests.length - confirmed;
  const summary = [
    confirmed > 0 ? `${confirmed} confirmed` : '',
    suspected > 0 ? `${suspected} suspected` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return `<section id="flaky"><h2>Flaky tests <span class="chip warn">${flaky.tests.length}</span></h2>
<p class="muted">${escapeHtml(summary)} · based on ${flaky.runsAnalyzed} recorded run${flaky.runsAnalyzed === 1 ? '' : 's'}. <strong>Confirmed</strong>: the test both failed and passed on the same code. <strong>Suspected</strong>: it keeps flipping between runs, but the code changed in between, so a real regression and fix cannot be ruled out.</p>
<div class="table-wrap"><table><thead><tr><th>Test</th><th>Verdict</th><th>Failed / observed</th><th>Evidence</th><th>Last failure (UTC)</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function securitySection(report: KuwasafeReport): string {
  const security = report.security;
  if (!security) {
    return `<section id="security"><h2>Security</h2><p class="muted">No security scan is attached to this report. Run <span class="mono">kuwasafe security scan</span> and re-render with <span class="mono">kuwasafe report</span>.</p></section>`;
  }
  const counts = ['critical', 'high', 'medium', 'low', 'info']
    .map(
      (severity) =>
        `<div class="card"><div class="n">${escapeHtml(String(security.counts[severity] ?? 0))}</div><div class="l">${escapeHtml(severity)}</div></div>`,
    )
    .join('');
  const rows = security.findings
    .slice(0, 80)
    .map((finding) => {
      const loc = finding.file
        ? `${escapeHtml(finding.file)}${finding.line ? `:${finding.line}` : ''}`
        : '–';
      return `<tr><td><span class="chip ${finding.severity === 'critical' || finding.severity === 'high' ? 'bad' : finding.severity === 'medium' ? 'warn' : ''}">${escapeHtml(finding.severity)}</span></td><td><div>${escapeHtml(finding.title)}</div><div class="muted mono">${escapeHtml(finding.ruleId)} · ${escapeHtml(finding.kind)}</div></td><td class="mono">${loc}</td></tr>`;
    })
    .join('');
  const scanners = security.scanners
    .map(
      (scanner) =>
        `<li><strong>${escapeHtml(scanner.id)}</strong> — ${escapeHtml(scanner.status)} · ${scanner.findingCount} finding(s)</li>`,
    )
    .join('');
  return `<section id="security"><h2>Security</h2>
<p class="muted">Last scan ${escapeHtml(security.startedAt)} · ${security.filesScanned} files. Findings stay labeled by kind; potential and manual-review items are not confirmed exploits.${security.htmlPath ? ` Full security dashboard: <span class="mono">${escapeHtml(security.htmlPath)}</span>.` : ''}</p>
<div class="cards">${counts}</div>
<ul>${scanners || '<li class="muted">No scanner summary.</li>'}</ul>
${
  security.findings.length === 0
    ? '<p class="muted">No active security findings in the last scan.</p>'
    : `<div class="table-wrap"><table><thead><tr><th>Severity</th><th>Finding</th><th>Location</th></tr></thead><tbody>${rows}</tbody></table></div>`
}
</section>`;
}

/**
 * Self-contained, responsive dashboard (overview, failures, coverage, test explorer, security, execution history).
 * No external resources are loaded, a strict CSP is set, and the page is fully readable without JavaScript.
 */
export function renderHtml(report: KuwasafeReport): string {
  const { run } = report;
  const title = `${report.projectName ? `${report.projectName} · ` : ''}kuwasafe report`;
  const framework = run.framework
    ? `${run.framework.primary ?? run.framework.detected.join(', ')} · ${run.framework.language}`
    : '';
  const meta = [
    `${run.runner}${run.runnerVersion ? ` ${run.runnerVersion}` : ''}`,
    framework,
    `node ${run.nodeVersion.replace(/^v/, '')}`,
    run.platform,
  ]
    .filter(Boolean)
    .join(' · ');
  const entries = historyWithCurrent(report);
  const failedCount =
    failedTestsOf(run.files).length +
    run.files.filter((file) => file.status === 'failed' && file.tests.length === 0).length;
  const flakyCount = report.flaky?.tests.length ?? 0;
  const securityCount = report.security?.findings.length ?? 0;
  const pill = run.success
    ? '<span class="pill pass">All tests passed</span>'
    : '<span class="pill fail">The test run failed</span>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>
<header class="hero"><div class="hero-in"><div><h1>${escapeHtml(title)}</h1><p class="sub">${escapeHtml(meta)} · ${escapeHtml(new Date(run.startedAt).toISOString())}</p></div>${pill}</div></header>
<nav class="top" aria-label="Sections"><div class="in"><a href="#overview">Overview</a><a href="#failures">Failures${failedCount > 0 ? `<span class="badge">${failedCount}</span>` : ''}</a><a href="#coverage">Coverage</a><a href="#tests">Tests</a><a href="#flaky">Flaky${flakyCount > 0 ? `<span class="badge warn">${flakyCount}</span>` : ''}</a><a href="#security">Security${securityCount > 0 ? `<span class="badge">${securityCount}</span>` : ''}</a><a href="#history">History</a><button type="button" id="theme" aria-label="Toggle dark mode">◐ Theme</button></div></nav>
<main>
${overviewSection(report, entries)}
${failuresSection(report)}
${coverageSection(report, entries)}
${testsSection(report)}
${flakySection(report)}
${securitySection(report)}
${historySection(report, entries)}
<footer>Generated by kuwasafe JS v${escapeHtml(run.kuwasafeVersion)} on ${escapeHtml(report.generatedAt)}${run.command ? ` · <span class="mono">${escapeHtml(run.command)}</span>` : ''}</footer>
</main><script>${SCRIPT}</script></body></html>
`;
}
