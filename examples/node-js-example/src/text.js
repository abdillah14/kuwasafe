export function capitalize(text) {
  if (typeof text !== 'string') {
    throw new TypeError('capitalize expects a string');
  }
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

export function wordCount(text) {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

export function truncate(text, maxLength, ellipsis = '…') {
  if (text.length <= maxLength) return text;
  return text.slice(0, Math.max(0, maxLength - ellipsis.length)) + ellipsis;
}
