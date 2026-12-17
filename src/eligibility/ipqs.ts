import { EligibilityEnv } from '../../shared/eligibility';
import { SsmParameter } from '../../shared/ssm';
import { getEnv } from '../helper/environment';
import { warn } from '../helper/logger';
import { readEligibilityParameter } from './parameters';

/**
 * The only code that talks to IPQS (IPQualityScore, Proxy & VPN Detection API) is this file. The rest of the service
 * sees `IpReputation`, in our own words: no name of an IPQS field leaves it.
 * The URL of the call has the API key, so it is never logged and never put into an error.
 * TECH DEBT (no ticket yet): the IPQS documentation was not reachable when this was written. Check the URL, the way
 * to give the key (the path, or a header) and the names of the fields below against
 * https://www.ipqualityscore.com/documentation
 */
/** The purchase page waits for this call, so a slow IPQS must not hold it for long */
const IPQS_TIMEOUT_MS = 3000;

/** What IPQS knows about an IP address that the purchase check needs */
export interface IpReputation {
  /** 0..100. The higher, the more likely the address is a proxy, a VPN or abused */
  fraudScore: number;
  /** ISO 3166-1 alpha-2, as IPQS says it. undefined when IPQS does not know the country */
  countryCode?: string;
  /** The IPQS flags that make an address not welcome: the names are the ones the SD lists (C2: IPQS) */
  flags: Record<ReputationFlag, boolean>;
  /** `Data Center` for a hosting provider, and `Residential`, `Corporate` and so on for the rest */
  connectionType?: string;
}

/** The names of the flags are the IPQS names, because the SD lists them like that */
export const ReputationFlag = {
  VPN: 'vpn',
  ACTIVE_VPN: 'active_vpn',
  TOR: 'tor',
  ACTIVE_TOR: 'active_tor',
  PROXY: 'proxy',
  BOT_STATUS: 'bot_status',
  FREQUENT_ABUSER: 'frequent_abuser',
  HIGH_RISK_ATTACKS: 'high_risk_attacks',
  IS_CRAWLER: 'is_crawler',
  SECURITY_SCANNER: 'security_scanner',
} as const;

export type ReputationFlag = (typeof ReputationFlag)[keyof typeof ReputationFlag];

/** IPQS did not answer, answered with an error, or answered with something that has no fraud score */
export class IpqsUnavailableError extends Error {
  constructor(reason: string) {
    super(`IPQS is unavailable: ${reason}`);
    this.name = 'IpqsUnavailableError';
  }
}

/** The fields of the answer that are used. Every field can be missing: IPQS leaves out what it does not know */
interface IpqsAnswer {
  success?: boolean;
  message?: string;
  fraud_score?: number;
  country_code?: string;
  connection_type?: string;
  [flag: string]: unknown;
}

/**
 * What IPQS says about the address.
 * Throws IpqsUnavailableError when the answer can not be used: the decision what to do about it is made by the
 * caller. A key that is not in SSM is a ParameterNotConfiguredError, and an outage of SSM is a ParameterUnavailableError
 */
export async function lookupIpReputation(ipAddress: string): Promise<IpReputation> {
  /** A key that was pasted by hand can have a line break at the end: it would become %0A in the URL */
  const apiKey: string = (await readEligibilityParameter(SsmParameter.IPQS_API_KEY)).trim();
  const url = `${getEnv(EligibilityEnv.IPQS_URL)}/${encodeURIComponent(apiKey)}/${encodeURIComponent(ipAddress)}`;

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(IPQS_TIMEOUT_MS) });
  } catch (error) {
    /** Only the name of the error: the message of a failed fetch can have the URL, which has the key */
    throw new IpqsUnavailableError(error instanceof Error ? error.name : 'the request failed');
  }
  if (!response.ok) {
    throw new IpqsUnavailableError(`HTTP ${response.status}`);
  }

  let answer: IpqsAnswer;
  try {
    answer = (await response.json()) as IpqsAnswer;
  } catch {
    throw new IpqsUnavailableError('the answer is not JSON');
  }
  return toIpReputation(answer);
}

/** An answer is used only when IPQS says it succeeded and it has a fraud score: a guess would let a VPN pass */
export function toIpReputation(answer: IpqsAnswer): IpReputation {
  if (answer.success !== true) {
    /** The message of IPQS ("Invalid or unauthorized key", a quota) goes to the log, never to the client */
    warn('IPQS refused the lookup: ', { message: answer.message });
    throw new IpqsUnavailableError('the lookup was not successful');
  }
  if (typeof answer.fraud_score !== 'number') {
    throw new IpqsUnavailableError('the answer has no fraud score');
  }
  const flags = Object.fromEntries(
    Object.values(ReputationFlag).map((flag) => [flag, answer[flag] === true])
  ) as Record<ReputationFlag, boolean>;
  return {
    fraudScore: answer.fraud_score,
    countryCode: isCountryCode(answer.country_code) ? answer.country_code : undefined,
    flags,
    connectionType: typeof answer.connection_type === 'string' ? answer.connection_type : undefined,
  };
}

/** Two letters. IPQS can say `N/A` or `--` for an address it does not know: that is not a country */
function isCountryCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z]{2}$/.test(value);
}
