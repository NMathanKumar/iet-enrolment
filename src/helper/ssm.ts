import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { SsmParameter } from '../../shared/ssm';
import { getEnv } from './environment';
import { log } from './logger';

/** The one SSM client of a lambda */
const client = new SSMClient({});

interface CachedParameter {
  value: string;
  /** undefined: the value is kept until the lambda instance goes away */
  expiresAt?: number;
}

/** The values this lambda instance has already read, by parameter name */
const cache = new Map<string, CachedParameter>();

/**
 * The value of a parameter of the SSM Parameter Store.
 * SSM is asked once per lambda instance, later calls take the value from the cache. A new value of the parameter is
 * seen after a cold start, or after `ttlMs` when the caller gives it. A parameter that people change while the
 * service runs (a list of countries, a rotated key) needs a `ttlMs`.
 * The name goes to the log, the value never does. A parameter that does not exist is an error
 */
export async function getParameterValue(parameter: SsmParameter, ttlMs?: number): Promise<string> {
  const name: string = getEnv(parameter);
  const cached: CachedParameter | undefined = cache.get(name);
  if (cached && (cached.expiresAt === undefined || cached.expiresAt > Date.now())) {
    return cached.value;
  }
  log(`[getParameterValue] name: ${name}`);
  /** Always decrypt: SSM ignores the flag for a plain String, so a SecureString can't be read encrypted by mistake */
  const command = new GetParameterCommand({
    Name: name,
    WithDecryption: true,
  });
  const { Parameter: found } = await client.send(command);
  if (found?.Value === undefined) {
    throw new Error(`SSM parameter ${name} has no value`);
  }
  cache.set(name, {
    value: found.Value,
    expiresAt: ttlMs === undefined ? undefined : Date.now() + ttlMs,
  });
  return found.Value;
}
