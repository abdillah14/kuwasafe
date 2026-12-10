export interface SlugOptions {
  separator?: string;
  maxLength?: number;
}

export function slugify(input: string, options: SlugOptions = {}): string {
  const separator = options.separator ?? '-';
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, 'g'), '');
  return options.maxLength ? slug.slice(0, options.maxLength) : slug;
}
