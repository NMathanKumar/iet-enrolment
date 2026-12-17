import { inspect } from 'node:util';

/** Masked when REDACT_PII=true (IDP: no PII in the logs) */
const PII_KEYS = new Set(['email', 'givenname', 'familyname', 'dateofbirth', 'gender', 'username', 'sourceip']);

let correlationId: string | undefined;

/** Every log line of the request starts with it */
export const setCorrelationId = (id: string | undefined): void => {
  correlationId = id;
};
export const getCorrelationId = (): string | undefined => correlationId;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object' || value instanceof Error) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, PII_KEYS.has(key.toLowerCase()) ? '[REDACTED]' : redact(item)])
  );
}

/** Prints objects in full (depth: null) instead of [Object] */
function wrapLogger(logger: (...args: unknown[]) => void): (...args: unknown[]) => void {
  return (...args: unknown[]) => {
    const prefix = correlationId ? [`correlationId=${correlationId}`] : [];
    const masked = process.env.REDACT_PII === 'true' ? args.map(redact) : args;
    logger(...prefix, ...masked.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: null }))));
  };
}

export const log = wrapLogger(console.log.bind(console));
export const warn = wrapLogger(console.warn.bind(console));
export const error = wrapLogger(console.error.bind(console));
