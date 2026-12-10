import readline from 'node:readline/promises';
import pc from 'picocolors';

declare const __KUWASAFE_VERSION__: string | undefined;
/** Replaced at build time; falls back to a development marker when running from source. */
export const KUWASAFE_VERSION: string =
  typeof __KUWASAFE_VERSION__ === 'string' ? __KUWASAFE_VERSION__ : '0.0.0-dev';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export interface Spinner {
  update(text: string): void;
  succeed(text?: string): void;
  fail(text?: string): void;
  stop(): void;
}

export interface SpinnerOptions {
  stream?: NodeJS.WriteStream;
  enabled?: boolean;
}

/**
 * A minimal progress indicator. It animates only on interactive terminals; elsewhere (CI, pipes)
 * it prints a single line per state change so logs stay readable.
 */
export function createSpinner(text: string, options: SpinnerOptions = {}): Spinner {
  const stream = options.stream ?? process.stderr;
  const animated = (options.enabled ?? true) && Boolean(stream.isTTY) && !process.env['CI'];
  let current = text;
  let frame = 0;
  let timer: NodeJS.Timeout | undefined;

  const clear = (): void => {
    if (animated) stream.write('\r\x1b[K');
  };
  const render = (): void => {
    stream.write(
      `\r\x1b[K${pc.cyan(SPINNER_FRAMES[frame % SPINNER_FRAMES.length] as string)} ${current}`,
    );
    frame += 1;
  };

  if (animated) {
    render();
    timer = setInterval(render, 90);
    timer.unref();
  } else if (options.enabled !== false) {
    stream.write(`${current}...\n`);
  }

  const finish = (symbol: string, message: string | undefined): void => {
    if (timer) clearInterval(timer);
    timer = undefined;
    clear();
    if (options.enabled !== false) stream.write(`${symbol} ${message ?? current}\n`);
  };

  return {
    update(next) {
      current = next;
    },
    succeed: (message) => finish(pc.green('✔'), message),
    fail: (message) => finish(pc.red('✖'), message),
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      clear();
    },
  };
}

/** Prompt abstraction so commands can run interactively, scripted in tests, or non-interactively. */
export interface Prompter {
  readonly interactive: boolean;
  confirm(question: string, defaultValue?: boolean): Promise<boolean>;
  select<T extends string>(
    question: string,
    choices: Array<{ value: T; label: string }>,
    defaultValue?: T,
  ): Promise<T>;
}

/** Answers every question with its default. Used for `--yes`, CI and piped input. */
export function createNonInteractivePrompter(assumeYes = false): Prompter {
  return {
    interactive: false,
    confirm: async (_question, defaultValue = false) => (assumeYes ? true : defaultValue),
    select: async (_question, choices, defaultValue) =>
      defaultValue ?? (choices[0]?.value as never),
  };
}

/** Terminal prompts using Node's readline. */
export function createReadlinePrompter(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stderr,
): Prompter {
  const ask = async (question: string): Promise<string> => {
    const rl = readline.createInterface({ input, output });
    try {
      return (await rl.question(question)).trim();
    } finally {
      rl.close();
    }
  };
  return {
    interactive: true,
    async confirm(question, defaultValue = false) {
      const hint = defaultValue ? 'Y/n' : 'y/N';
      const answer = (await ask(`${pc.cyan('?')} ${question} (${hint}) `)).toLowerCase();
      if (answer === '') return defaultValue;
      return answer === 'y' || answer === 'yes';
    },
    async select(question, choices, defaultValue) {
      const fallback = defaultValue ?? (choices[0]?.value as (typeof choices)[number]['value']);
      const lines = choices.map(
        (choice, index) =>
          `  ${index + 1}) ${choice.label}${choice.value === fallback ? pc.dim(' (default)') : ''}`,
      );
      const answer = await ask(
        `${pc.cyan('?')} ${question}\n${lines.join('\n')}\n  Choose [1-${choices.length}]: `,
      );
      if (answer === '') return fallback;
      const index = Number.parseInt(answer, 10);
      const picked = Number.isInteger(index)
        ? choices[index - 1]
        : choices.find((c) => c.value === answer);
      return picked ? picked.value : fallback;
    },
  };
}

/** Renders rows as an aligned plain-text table. */
export function formatTable(headers: string[], rows: string[][]): string {
  // eslint-disable-next-line no-control-regex
  const strip = (value: string): string => value.replace(/\x1b\[[0-9;]*m/g, '');
  const widths = headers.map((header, column) =>
    Math.max(strip(header).length, ...rows.map((row) => strip(row[column] ?? '').length)),
  );
  const pad = (value: string, width: number): string =>
    value + ' '.repeat(Math.max(0, width - strip(value).length));
  const line = (cells: string[]): string =>
    cells
      .map((cell, column) => pad(cell, widths[column] ?? 0))
      .join('  ')
      .trimEnd();
  return [
    line(headers.map((h) => pc.bold(h))),
    line(widths.map((w) => '─'.repeat(w))),
    ...rows.map(line),
  ].join('\n');
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export { pc as colors };
