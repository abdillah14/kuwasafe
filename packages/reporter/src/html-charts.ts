/**
 * Dependency-free inline SVG / HTML chart helpers for the dashboard. Every function returns a string of
 * markup; all dynamic text goes through `escapeHtml`, and numbers are clamped and formatted here so a
 * malformed value can never break the document.
 */

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Removes ANSI colour codes and control characters that make no sense in a report. */
export function cleanText(text: string): string {
  /* eslint-disable no-control-regex -- stripping control characters is the purpose of this function */
  const cleaned = text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  /* eslint-enable no-control-regex */
  return cleaned;
}

export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'muted';

/** Numbers in markup must be finite; anything else collapses to `fallback`. */
function num(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function fixed(value: number, digits = 1): string {
  return num(value).toFixed(digits).replace(/\.0+$/, '');
}

export interface DonutSegment {
  value: number;
  tone: Tone;
  label: string;
}

/** A ring chart split into segments, with text in the middle. */
export function donut(
  segments: DonutSegment[],
  options: { size?: number; thickness?: number; center?: string; caption?: string; label: string },
): string {
  const size = options.size ?? 150;
  const thickness = options.thickness ?? 18;
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, segment) => sum + Math.max(0, num(segment.value)), 0);
  const middle = size / 2;
  let offset = 0;
  const arcs = segments
    .filter((segment) => segment.value > 0 && total > 0)
    .map((segment) => {
      const length = (segment.value / total) * circumference;
      const arc = `<circle class="stroke-${segment.tone}" cx="${middle}" cy="${middle}" r="${fixed(radius, 2)}" fill="none" stroke-width="${thickness}" stroke-dasharray="${fixed(length, 2)} ${fixed(circumference - length, 2)}" stroke-dashoffset="${fixed(-offset, 2)}"><title>${escapeHtml(segment.label)}: ${segment.value}</title></circle>`;
      offset += length;
      return arc;
    })
    .join('');
  const track = `<circle class="track" cx="${middle}" cy="${middle}" r="${fixed(radius, 2)}" fill="none" stroke-width="${thickness}"/>`;
  const text = options.center
    ? `<text x="${middle}" y="${middle}" class="donut-n" text-anchor="middle" dominant-baseline="central">${escapeHtml(options.center)}</text>${options.caption ? `<text x="${middle}" y="${middle + size * 0.17}" class="donut-c" text-anchor="middle">${escapeHtml(options.caption)}</text>` : ''}`
    : '';
  return `<svg class="donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${escapeHtml(options.label)}">${track}<g transform="rotate(-90 ${middle} ${middle})">${arcs}</g>${text}</svg>`;
}

/** A single-value gauge ring (for coverage percentages). */
export function gauge(
  percent: number,
  tone: Tone,
  options: { size?: number; label: string; text: string },
): string {
  const size = options.size ?? 84;
  const thickness = 9;
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, num(percent)));
  const length = (clamped / 100) * circumference;
  const middle = size / 2;
  return `<svg class="gauge" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${escapeHtml(options.label)}"><circle class="track" cx="${middle}" cy="${middle}" r="${fixed(radius, 2)}" fill="none" stroke-width="${thickness}"/><circle class="stroke-${tone}" cx="${middle}" cy="${middle}" r="${fixed(radius, 2)}" fill="none" stroke-width="${thickness}" stroke-linecap="round" stroke-dasharray="${fixed(length, 2)} ${fixed(circumference - length, 2)}" transform="rotate(-90 ${middle} ${middle})"/><text x="${middle}" y="${middle}" class="gauge-n" text-anchor="middle" dominant-baseline="central">${escapeHtml(options.text)}</text></svg>`;
}

export interface HBarRow {
  label: string;
  /** Raw value used for the bar length. */
  value: number;
  /** Text shown at the end of the row. */
  display: string;
  tone?: Tone;
  title?: string;
}

/** Horizontal bar list rendered as HTML (text stays selectable and wraps on narrow screens). */
export function hbars(rows: HBarRow[], emptyText: string): string {
  if (rows.length === 0) return `<p class="muted">${escapeHtml(emptyText)}</p>`;
  const max = Math.max(...rows.map((row) => num(row.value)), 1);
  return `<div class="hbars">${rows
    .map((row) => {
      const width = Math.max(2, Math.min(100, (num(row.value) / max) * 100));
      return `<div class="hbar" title="${escapeHtml(row.title ?? row.label)}"><span class="lbl">${escapeHtml(row.label)}</span><span class="track-h"><i class="fill-${row.tone ?? 'info'}" style="width:${fixed(width)}%"></i></span><span class="val">${escapeHtml(row.display)}</span></div>`;
    })
    .join('')}</div>`;
}

export interface StackBar {
  /** Tooltip text. */
  title: string;
  /** Bottom to top. */
  parts: Array<{ value: number; tone: Tone }>;
}

/** Vertical stacked bars; heights are relative to the tallest bar. */
export function stackedBars(bars: StackBar[], options: { label: string; height?: number }): string {
  const height = options.height ?? 120;
  const width = 600;
  if (bars.length === 0) return '';
  const totals = bars.map((bar) =>
    bar.parts.reduce((sum, part) => sum + Math.max(0, num(part.value)), 0),
  );
  const max = Math.max(...totals, 1);
  const slot = width / bars.length;
  const barWidth = Math.max(3, Math.min(34, slot * 0.7));
  const rects = bars
    .map((bar, index) => {
      const x = index * slot + (slot - barWidth) / 2;
      let y = height - 2;
      const pieces = bar.parts
        .filter((part) => part.value > 0)
        .map((part) => {
          const h = (Math.max(0, num(part.value)) / max) * (height - 8);
          y -= h;
          return `<rect class="fill-${part.tone}" x="${fixed(x)}" y="${fixed(y)}" width="${fixed(barWidth)}" height="${fixed(h)}" rx="1.5"/>`;
        })
        .join('');
      return `<g>${pieces || `<rect class="fill-muted" x="${fixed(x)}" y="${height - 4}" width="${fixed(barWidth)}" height="2"/>`}<title>${escapeHtml(bar.title)}</title></g>`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(options.label)}"><line class="grid" x1="0" y1="${height - 1}" x2="${width}" y2="${height - 1}"/>${rects}</svg>`;
}

export interface LineSeries {
  tone: Tone;
  name: string;
  points: Array<{ value: number; title: string }>;
}

/** Line chart on a fixed 0–100 scale (percentages). Needs at least two points to draw a line. */
export function lineChart(
  series: LineSeries[],
  options: { label: string; height?: number },
): string {
  const height = options.height ?? 140;
  const width = 600;
  const pad = 6;
  const usable = series.filter((s) => s.points.length >= 2);
  if (usable.length === 0) return '';
  const longest = Math.max(...usable.map((s) => s.points.length));
  const xOf = (index: number, count: number): number =>
    pad + (count === 1 ? 0 : (index / (count - 1)) * (width - pad * 2));
  const yOf = (value: number): number =>
    height - pad - (Math.max(0, Math.min(100, num(value))) / 100) * (height - pad * 2);
  const grid = [0, 50, 100]
    .map(
      (tick) =>
        `<line class="grid" x1="0" y1="${fixed(yOf(tick))}" x2="${width}" y2="${fixed(yOf(tick))}"/>`,
    )
    .join('');
  const lines = usable
    .map((s) => {
      const coords = s.points.map(
        (p, i) => `${fixed(xOf(i, s.points.length))},${fixed(yOf(p.value))}`,
      );
      const dots = s.points
        .map(
          (p, i) =>
            `<circle class="fill-${s.tone}" cx="${fixed(xOf(i, s.points.length))}" cy="${fixed(yOf(p.value))}" r="${longest > 40 ? 1.6 : 3}"><title>${escapeHtml(p.title)}</title></circle>`,
        )
        .join('');
      return `<polyline class="stroke-${s.tone}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${coords.join(' ')}"/>${dots}`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(options.label)}">${grid}${lines}</svg>`;
}

/** Colour legend entries for a chart. */
export function legend(items: Array<{ tone: Tone; label: string }>): string {
  return `<ul class="legend">${items
    .map((item) => `<li><i class="fill-${item.tone}"></i>${escapeHtml(item.label)}</li>`)
    .join('')}</ul>`;
}
