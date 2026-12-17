import type { SsmParameter } from '../../shared/ssm';
import { getEnv } from '../helper/environment';
import { getParameterValue } from '../helper/ssm';

/**
 * How long a lambda instance keeps the key of IPQS and the list of the countries. The list is changed by hand while
 * the service runs, and the key is rotated, so the values must not live as long as the instance (SD: opening a
 * country needs no deploy). Not in the requirements: the time is a balance between the calls to SSM and the delay
 */
const PARAMETER_CACHE_MS = 2 * 60 * 1000;

/** The status codes of SSM that mean "try later", not "the deploy is wrong" */
const TRANSIENT_STATUS_FROM = 500;

/** The name that SSM gives the error of a parameter that does not exist */
const PARAMETER_NOT_FOUND = 'ParameterNotFound';

/** The errors of SSM and of the network that pass: a retry can help */
const TRANSIENT_ERRORS: ReadonlySet<string> = new Set([
  'ThrottlingException',
  'TooManyRequestsException',
  'RequestTimeout',
  'TimeoutError',
  'InternalServerError',
  'ServiceUnavailable',
]);

/**
 * SSM did not answer, or answered "later": the parameter may be right. The purchase check stops the test taker in
 * this case, and the test taker sees a 503
 */
export class ParameterUnavailableError extends Error {
  constructor(reason: string) {
    super(`An SSM parameter of the eligibility check is unavailable: ${reason}`);
    this.name = 'ParameterUnavailableError';
  }
}

/**
 * The parameter is not in SSM, or its value is empty: the stage has not been set up for the check yet. The purchase
 * check is skipped then and the test taker passes, as if there were no check. The log has an error, because on a stage
 * that sells tests this is a mistake that someone must fix
 */
export class ParameterNotConfiguredError extends Error {
  constructor(name: string, reason: string) {
    super(`The SSM parameter ${name} of the eligibility check ${reason}`);
    this.name = 'ParameterNotConfiguredError';
  }
}

/**
 * The value of a parameter of the eligibility check, kept for a short time.
 * A parameter that is missing or empty is a ParameterNotConfiguredError. An outage of SSM (throttling, a timeout, a
 * 5xx) is a ParameterUnavailableError. Any other error (no right to read, a wrong name) goes on and is a 500
 */
export async function readEligibilityParameter(parameter: SsmParameter): Promise<string> {
  const name: string = getEnv(parameter, false) ?? parameter;
  let value: string;
  try {
    value = await getParameterValue(parameter, PARAMETER_CACHE_MS);
  } catch (error) {
    if (error instanceof Error && error.name === PARAMETER_NOT_FOUND) {
      throw new ParameterNotConfiguredError(name, 'does not exist');
    }
    if (isTransient(error)) {
      throw new ParameterUnavailableError(error instanceof Error ? error.name : 'the request failed');
    }
    throw error;
  }
  if (value.trim() === '') {
    throw new ParameterNotConfiguredError(name, 'is empty');
  }
  return value;
}

function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const status: number | undefined = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return TRANSIENT_ERRORS.has(error.name) || (status !== undefined && status >= TRANSIENT_STATUS_FROM);
}
