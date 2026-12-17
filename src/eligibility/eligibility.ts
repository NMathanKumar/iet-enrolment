import { DEFAULT_FRAUD_SCORE_THRESHOLD, EligibilityEnv } from '../../shared/eligibility';
import { SsmParameter } from '../../shared/ssm';
import { getEnv } from '../helper/environment';
import { Conflict, ErrorCode, type HttpError, ServiceUnavailable } from '../helper/http-error';
import { error as logError, log, warn } from '../helper/logger';
import { type IpReputation, IpqsUnavailableError, lookupIpReputation, ReputationFlag } from './ipqs';
import { ParameterNotConfiguredError, ParameterUnavailableError, readEligibilityParameter } from './parameters';

/** The data center value of `connection_type` of IPQS (SD C2: IPQS) */
const DATA_CENTER = 'data center';

/** Not in the requirements: a limit, so that the cache of one lambda instance can not grow without end */
export const MAX_CACHED_ADDRESSES = 1000;

/** To turn `eligibility.cacheSeconds` into milliseconds */
const MS_IN_SECOND = 1000;

/** The text of PRD 2.2 "VPN or Proxy Purchase Block", word for word */
const VPN_OR_PROXY_MESSAGE =
  'Please turn off your VPN or proxy so we can confirm test availability in your location, then try purchasing again.';

/** The text of PRD 2.2 "Unsupported Country Purchase Block", word for word */
const COUNTRY_NOT_AVAILABLE_MESSAGE =
  "The IDP English Test isn't currently available for purchase in your country. You haven't been charged. You can still practise for free.";

/** Not in the PRD: the check could not decide, so the test taker is stopped (the check is fail-closed) */
const CHECK_UNAVAILABLE_MESSAGE =
  'We could not confirm test availability in your location. Please try again in a few minutes.';

/**
 * The purchase check of the SD ("Eligibility check"): before an enrolment is created, the IP address of the test
 * taker is looked up in IPQS. A VPN, a proxy, Tor, a bot or a data center is refused, and so is a country where the
 * test is not sold. Nothing is saved and no payment is started, so nobody is charged.
 * The messages are the ones of PRD 2.2, word for word. The client never gets the answer of IPQS.
 *
 * Throws when the test taker may not buy a test now.
 * The check is fail-closed: when it can not decide (IPQS does not answer or gives nothing usable, the request has no
 * address, SSM is throttled or does not answer), the test taker is stopped with a 503.
 * The one exception is a stage that is not set up: when the key of IPQS or the list of the countries is not in SSM, or
 * is empty, the check is skipped, the test taker passes, and the log gets an error. This lets a stage without the
 * parameters (a personal stack, a new stage) sell tests; on a stage that sells for real it must never happen.
 * `sourceIp` is the address of the caller as API Gateway saw it. `X-Forwarded-For` is not used: the caller writes
 * that header, and a VPN user could use it to give any address
 */
export async function assertEligibleToPurchase(sourceIp: string | undefined): Promise<void> {
  try {
    await checkAddress(sourceIp);
  } catch (error) {
    if (error instanceof ParameterNotConfiguredError) {
      logError(`Eligibility: the check is skipped and the test taker passes. ${error.message}`);
      return;
    }
    if (error instanceof ParameterUnavailableError) {
      warn(error.message);
      throw checkUnavailable();
    }
    throw error;
  }
}

async function checkAddress(sourceIp: string | undefined): Promise<void> {
  const reputation: IpReputation | undefined = await findReputation(sourceIp);
  if (!reputation) {
    throw refuse('there is no reputation of the address');
  }
  if (isAnonymised(reputation, getFraudScoreThreshold())) {
    log('Eligibility: refused, the address is anonymised: ', { fraudScore: reputation.fraudScore });
    throw Conflict(VPN_OR_PROXY_MESSAGE, {
      title: 'VPN or proxy detected',
      code: ErrorCode.VPN_OR_PROXY_DETECTED,
    });
  }
  if (!reputation.countryCode) {
    throw refuse('IPQS does not know the country');
  }

  /** The list is read after the VPN check: an address that is refused needs no list */
  const rawCountries: string = await readEligibilityParameter(SsmParameter.ELIGIBILITY_SUPPORTED_COUNTRIES);
  const supportedCountries: Set<string> = parseCountries(rawCountries);
  if (!isCountrySupported(reputation.countryCode, supportedCountries)) {
    log('Eligibility: refused, the country is not supported: ', { countryCode: reputation.countryCode });
    throw Conflict(COUNTRY_NOT_AVAILABLE_MESSAGE, {
      title: 'Test not available in your country',
      code: ErrorCode.COUNTRY_NOT_AVAILABLE,
    });
  }
  log('Eligibility: passed');
}

/**
 * The address is not welcome: its fraud score is above the threshold, or one of the flags of the SD is set, or it
 * comes from a data center. The score and the flags are checked separately because IPQS can give a low score to
 * a known VPN
 */
export function isAnonymised(reputation: IpReputation, fraudScoreThreshold: number): boolean {
  const hasFlag: boolean = Object.values(ReputationFlag).some((flag) => reputation.flags[flag]);
  const isDataCenter: boolean = reputation.connectionType?.toLowerCase() === DATA_CENTER;
  return reputation.fraudScore > fraudScoreThreshold || hasFlag || isDataCenter;
}

/** `AU,nz, GB` gives the set AU, NZ, GB. A blank entry is skipped */
export function parseCountries(value: string): Set<string> {
  return new Set(
    value
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean)
  );
}

/** The country code of IPQS and the list are ISO 3166-1 alpha-2: the case does not matter */
export function isCountrySupported(countryCode: string, supportedCountries: ReadonlySet<string>): boolean {
  return supportedCountries.has(countryCode.toUpperCase());
}

/**
 * The reputation of the address, from IPQS or from the cache. undefined when it can not be found: no address, or
 * IPQS is unavailable. The caller stops the test taker then
 */
async function findReputation(sourceIp: string | undefined): Promise<IpReputation | undefined> {
  if (!sourceIp) {
    warn('Eligibility: the request has no source IP address');
    return undefined;
  }
  const cached: IpReputation | undefined = readCache(sourceIp);
  if (cached) {
    return cached;
  }
  try {
    const reputation: IpReputation = await lookupIpReputation(sourceIp);
    writeCache(sourceIp, reputation);
    return reputation;
  } catch (error) {
    if (error instanceof IpqsUnavailableError) {
      warn(error.message);
      return undefined;
    }
    throw error;
  }
}

/** The check could not decide: the log says why, and the test taker is stopped */
function refuse(reason: string): HttpError {
  warn(`Eligibility: the check could not decide (${reason}), the test taker is stopped`);
  return checkUnavailable();
}

/** The 503 of a check that could not decide: the message is for the test taker, the code is for the client */
function checkUnavailable(): HttpError {
  return ServiceUnavailable(CHECK_UNAVAILABLE_MESSAGE, {
    title: 'Eligibility check unavailable',
    code: ErrorCode.ELIGIBILITY_CHECK_UNAVAILABLE,
  });
}

/** A value of the stage config that is not a positive number is a mistake: the default is used, and the log says so */
export function getFraudScoreThreshold(): number {
  const rawThreshold: string | undefined = getEnv(EligibilityEnv.FRAUD_SCORE_THRESHOLD, false);
  const threshold = Number(rawThreshold);
  if (Number.isFinite(threshold) && threshold > 0) {
    return threshold;
  }
  warn(
    `Eligibility: the fraud score threshold of the stage is not a positive number, ${DEFAULT_FRAUD_SCORE_THRESHOLD} is used`
  );
  return DEFAULT_FRAUD_SCORE_THRESHOLD;
}

interface CachedReputation {
  reputation: IpReputation;
  expiresAt: number;
}

/**
 * The answers of IPQS that this lambda instance has, by address. SD R13: the result is kept briefly, so a test
 * taker who presses "Purchase" again does not cost another lookup. Only the reputation is kept: the address is the
 * key and stays in memory only until the instance goes away
 */
const cache = new Map<string, CachedReputation>();

function getCacheSeconds(): number {
  const rawSeconds: string | undefined = getEnv(EligibilityEnv.CACHE_SECONDS, false);
  const seconds = Number(rawSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function readCache(sourceIp: string): IpReputation | undefined {
  const entry = cache.get(sourceIp);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    cache.delete(sourceIp);
    return undefined;
  }
  return entry.reputation;
}

function writeCache(sourceIp: string, reputation: IpReputation): void {
  const seconds: number = getCacheSeconds();
  if (seconds === 0) {
    return;
  }
  if (cache.size >= MAX_CACHED_ADDRESSES) {
    cache.clear();
  }
  cache.set(sourceIp, {
    reputation,
    expiresAt: Date.now() + seconds * MS_IN_SECOND,
  });
}

/** For the tests: a cached answer of an earlier test must not decide the next one */
export function clearEligibilityCache(): void {
  cache.clear();
}
