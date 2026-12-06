export type LogLevel = 'info' | 'warn' | 'error';

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export function createLogger(options: { silent?: boolean; sink?: (line: string, level: LogLevel) => void } = {}): Logger {
  const write = (level: LogLevel, event: string, fields?: LogFields): void => {
    if (options.silent) return;
    const payload = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      ...fields,
    });
    if (options.sink) {
      options.sink(payload, level);
      return;
    }
    if (level === 'error' || level === 'warn') {
      process.stderr.write(`${payload}\n`);
    } else {
      process.stdout.write(`${payload}\n`);
    }
  };

  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  };
}
