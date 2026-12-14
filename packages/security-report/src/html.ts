import { countBySeverity, type Finding, type ScanResult } from '@kuwasafe/security-core';
import { summarizeByCwe, summarizeByOwasp } from '@kuwasafe/security-compliance';
import { allRules } from '@kuwasafe/security-rules';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function groupCount(
  findings: readonly Finding[],
  key: (finding: Finding) => string,
): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const finding of findings) {
    const value = key(finding);
    map.set(value, (map.get(value) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function findingCard(finding: Finding): string {
  const loc = finding.location
    ? `${escapeHtml(finding.location.file)}:${finding.location.line}`
    : '–';
  const refs = finding.references
    .map((href) => `<li><a href="${escapeHtml(href)}">${escapeHtml(href)}</a></li>`)
    .join('');
  const trace = (finding.evidence.trace ?? [])
    .map((step) => `<li>${escapeHtml(step.file)}:${step.line} — ${escapeHtml(step.note)}</li>`)
    .join('');
  return `<details class="finding" id="${escapeHtml(finding.id)}">
<summary><span class="sev ${escapeHtml(finding.severity)}">${escapeHtml(finding.severity)}</span>
<strong>${escapeHtml(finding.title)}</strong>
<code>${escapeHtml(finding.ruleId)}</code>
<span class="muted">${escapeHtml(finding.kind)} · ${loc}</span></summary>
<p>${escapeHtml(finding.description)}</p>
<p><b>Why it matters.</b> ${escapeHtml(finding.impact)}</p>
<p><b>Recommended fix.</b> ${escapeHtml(finding.remediation)}</p>
<p class="muted">Confidence ${escapeHtml(finding.confidence)} · Fix ${escapeHtml(finding.fix.availability)} · Verification ${escapeHtml(finding.verification.status)} · ${escapeHtml(finding.id)}</p>
${finding.evidence.snippet ? `<pre>${escapeHtml(finding.evidence.snippet)}</pre>` : ''}
${trace ? `<p><b>Trace</b></p><ol>${trace}</ol>` : ''}
${finding.package ? `<p>Package <code>${escapeHtml(finding.package.name)}@${escapeHtml(finding.package.version)}</code>${finding.package.fixedIn?.[0] ? ` · fixed in ${escapeHtml(finding.package.fixedIn[0])}` : ''}</p>` : ''}
${refs ? `<p><b>References</b></p><ul>${refs}</ul>` : ''}
<p class="muted">CWE ${escapeHtml(finding.cwe.join(', ') || '—')} · OWASP ${escapeHtml([...finding.owasp, ...finding.owaspApi].join(', ') || '—')} · source ${escapeHtml(finding.source.engine)}</p>
</details>`;
}

export interface SecurityHtmlOptions {
  history?: Array<{ startedAt: string; counts: Record<string, number>; findings: number }>;
}

export function renderSecurityHtml(result: ScanResult, options: SecurityHtmlOptions = {}): string {
  const counts = countBySeverity(result.findings);
  const owasp = summarizeByOwasp(result.findings);
  const cwes = summarizeByCwe(result.findings);
  const byFile = groupCount(result.findings, (finding) => finding.location?.file ?? '(no file)');
  const byFramework = groupCount(
    result.findings,
    (finding) => (finding.frameworks ?? result.frameworks).join(', ') || 'node',
  );
  const deps = result.findings.filter((finding) => finding.package);
  const secrets = result.findings.filter((finding) => finding.category === 'secrets');
  const rules = allRules();
  const history = options.history ?? [];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'">
<title>kuwasafe security report</title>
<style>
:root{--bg:#f7f4ef;--ink:#1c1917;--muted:#78716c;--card:#fff;--bad:#b91c1c;--warn:#b45309;--ok:#166534;--line:#e7e5e4}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Segoe UI",system-ui,sans-serif;background:linear-gradient(180deg,#efe7dc,#f7f4ef 40%);color:var(--ink)}
main{max-width:1100px;margin:0 auto;padding:2rem 1.25rem 4rem}h1{font-size:1.8rem;margin:0 0 .25rem}
.muted{color:var(--muted)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:.75rem;margin:1.25rem 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem}.card b{display:block;font-size:1.4rem}
.finding{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:.75rem 1rem;margin:.6rem 0}
.finding summary{cursor:pointer}a{color:#1d4ed8}
.sev{display:inline-block;padding:.1rem .45rem;border-radius:999px;font-size:.75rem;color:#fff;background:#57534e;margin-right:.4rem}
.sev.critical,.sev.high{background:var(--bad)}.sev.medium{background:var(--warn)}.sev.low,.sev.info{background:#57534e}
pre{white-space:pre-wrap;background:#f5f5f4;padding:.5rem;border-radius:8px;font-size:.85rem}code{font-family:ui-monospace,Consolas,monospace}
.limit{margin-top:1.5rem;padding:1rem;border-left:4px solid var(--warn);background:#fff7ed}
nav a{margin-right:1rem}
</style>
</head>
<body>
<main>
<h1>kuwasafe security</h1>
<p class="muted">${escapeHtml(result.startedAt)} · ${result.filesScanned} files · ${escapeHtml(result.frameworks.join(', ') || 'node')} · ${result.durationMs}ms</p>
<nav>
<a href="#overview">Overview</a>
<a href="#findings">Findings</a>
<a href="#deps">Dependencies</a>
<a href="#secrets">Secrets</a>
<a href="#rules">Rules</a>
<a href="#compliance">Compliance</a>
<a href="#history">History</a>
</nav>
<section class="cards" id="overview">
<div class="card"><b>${counts.critical}</b>critical</div>
<div class="card"><b>${counts.high}</b>high</div>
<div class="card"><b>${counts.medium}</b>medium</div>
<div class="card"><b>${counts.low}</b>low</div>
<div class="card"><b>${counts.info}</b>info</div>
<div class="card"><b>${result.findings.length}</b>active</div>
<div class="card"><b>${result.suppressed.length}</b>suppressed</div>
<div class="card"><b>${result.baselined.length}</b>baselined</div>
</section>
<section>
<h2>Scanners</h2>
<ul>${result.scanners
    .map(
      (scanner) =>
        `<li><strong>${escapeHtml(scanner.id)}</strong> — ${escapeHtml(scanner.status)}${scanner.error ? ` (${escapeHtml(scanner.error)})` : ''} · ${scanner.findingCount} finding(s)${scanner.intelligence.map((item) => ` · ${escapeHtml(item.source)}: ${item.queried ? 'queried' : 'not queried'} (${escapeHtml(item.detail)})`).join('')}</li>`,
    )
    .join('')}</ul>
</section>
<section>
<h2>Findings by file</h2>
<ul>${byFile.map(([file, count]) => `<li>${escapeHtml(file)} (${count})</li>`).join('') || '<li class="muted">None.</li>'}</ul>
<h2>Findings by framework</h2>
<ul>${byFramework.map(([name, count]) => `<li>${escapeHtml(name)} (${count})</li>`).join('')}</ul>
</section>
<section id="findings">
<h2>Findings</h2>
<p class="muted">Open a finding to see evidence, impact, remediation, references, fix availability and verification status. Secret values are redacted.</p>
${
  result.findings.length === 0
    ? '<p class="muted">No active security findings.</p>'
    : result.findings.map(findingCard).join('')
}
</section>
<section id="deps">
<h2>Dependency vulnerabilities</h2>
${
  deps.length === 0
    ? '<p class="muted">No dependency findings in this scan.</p>'
    : `<ul>${deps
        .map(
          (finding) =>
            `<li><a href="#${escapeHtml(finding.id)}">${escapeHtml(finding.package?.name ?? '')}@${escapeHtml(finding.package?.version ?? '')}</a> — ${escapeHtml(finding.title)}</li>`,
        )
        .join('')}</ul>`
}
</section>
<section id="secrets">
<h2>Secret detection</h2>
<p class="muted">Values are never shown. Hints, when present, are length-only.</p>
${
  secrets.length === 0
    ? '<p class="muted">No secret findings.</p>'
    : `<ul>${secrets
        .map(
          (finding) =>
            `<li><a href="#${escapeHtml(finding.id)}">${escapeHtml(finding.ruleId)}</a> ${escapeHtml(finding.location?.file ?? '')}:${finding.location?.line ?? ''} ${escapeHtml(String(finding.evidence.details?.['hint'] ?? ''))}</li>`,
        )
        .join('')}</ul>`
}
</section>
<section id="rules">
<h2>Rule catalog</h2>
<ul>${rules
    .map(
      (rule) =>
        `<li><code>${escapeHtml(rule.id)}</code> ${escapeHtml(rule.severity)} · ${escapeHtml(rule.title)} — ${escapeHtml(rule.limitations[0] ?? '')}</li>`,
    )
    .join('')}</ul>
</section>
<section id="compliance">
<h2>OWASP</h2>
<ul>${owasp.map((entry) => `<li>${escapeHtml(entry.code)} ${escapeHtml(entry.label)} (${entry.count})</li>`).join('') || '<li class="muted">No mapped findings.</li>'}</ul>
<h2>CWE</h2>
<ul>${cwes.map((entry) => `<li><a href="${escapeHtml(entry.url)}">${escapeHtml(entry.cwe)}</a> (${entry.count})</li>`).join('') || '<li class="muted">No CWE mapping.</li>'}</ul>
</section>
<section id="history">
<h2>Security trend</h2>
${
  history.length === 0
    ? '<p class="muted">No previous scans recorded yet.</p>'
    : `<ol>${history
        .map(
          (entry) =>
            `<li>${escapeHtml(entry.startedAt)} — ${entry.findings} finding(s); critical ${entry.counts['critical'] ?? 0}, high ${entry.counts['high'] ?? 0}</li>`,
        )
        .join('')}</ol>`
}
</section>
<section class="limit">
<h2>Limitations</h2>
<ul>${result.limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
<p class="muted">Suppressed: ${result.suppressed.length} · Baselined: ${result.baselined.length}. Secret values are redacted. This dashboard has no scripts, so findings cannot leak through client-side state.</p>
</section>
</main>
</body>
</html>`;
}
