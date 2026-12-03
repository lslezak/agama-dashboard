import { redact } from "./redact";

/**
 * The only module allowed to use `console` (ESLint `no-console`, SPECIFICATION.md §9.2). Every
 * argument passes through {@link redact} first, so passwords and tokens never reach the console.
 */
export const logger = {
  debug: (...args: unknown[]): void => console.debug(...args.map(redact)),
  info: (...args: unknown[]): void => console.info(...args.map(redact)),
  warn: (...args: unknown[]): void => console.warn(...args.map(redact)),
  error: (...args: unknown[]): void => console.error(...args.map(redact)),
};
