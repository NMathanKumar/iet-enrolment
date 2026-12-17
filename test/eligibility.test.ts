import { call, claimsOf, tables } from './helpers/fake-aws';
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { SSMClient } from '@aws-sdk/client-ssm';
import { EligibilityEnv } from '../shared/eligibility';
import { SsmParameter } from '../shared/ssm';
import { createTestTakerMeEnrolment } from '../src/api/enrolments/post';
import { createTestTakerMe } from '../src/api/test-takers/post';
import {
  assertEligibleToPurchase,
  clearEligibilityCache,
  getFraudScoreThreshold,
  isAnonymised,
  isCountrySupported,
  MAX_CACHED_ADDRESSES,
  parseCountries,
} from '../src/eligibility/eligibility';
import { type IpReputation, IpqsUnavailableError, ReputationFlag, toIpReputation } from '../src/eligibility/ipqs';
import { ErrorCode } from '../src/helper/http-error';

const API_KEY = 'secret-ipqs-key';
const IP_ADDRESS = '203.0.113.7';
const claims = claimsOf('sub-ada');

/** The words of PRD 2.2: the client shows `message` as it is */
const VPN_MESSAGE =
  'Please turn off your VPN or proxy so we can confirm test availability in your location, then try purchasing again.';
const COUNTRY_MESSAGE =
  "The IDP English Test isn't currently available for purchase in your country. You haven't been charged. You can still practise for free.";

/** What SSM answers in a test: the key, the list of the countries, or an error. `reads` are the names it was asked for */
let apiKeyInSsm = API_KEY;
let countriesInSsm = 'AU,NZ,GB';
let ssmError: Error | undefined;
/** The error is thrown only for the names that start with this */
let ssmErrorOnlyFor = '';
const reads: string[] = [];
let parameterCounter = 0;

/** The helper keeps a value by the name of the parameter, so every test has names of its own and reads SSM again */
function useFreshParameterNames(): void {
  parameterCounter += 1;
  Object.assign(process.env, {
    [SsmParameter.IPQS_API_KEY]: `eligibility/ipqs-api-key-${parameterCounter}`,
    [SsmParameter.ELIGIBILITY_SUPPORTED_COUNTRIES]: `eligibility/supported-countries-${parameterCounter}`,
  });
}

mock.method(SSMClient.prototype, 'send', async ({ input }: { input: { Name: string } }) => {
  reads.push(input.Name);
  if (ssmError && input.Name.startsWith(ssmErrorOnlyFor)) {
    throw ssmError;
  }
  return { Parameter: { Value: input.Name.startsWith('eligibility/ipqs-api-key') ? apiKeyInSsm : countriesInSsm } };
});
/** What IPQS says about an address that is clean and in Australia, with the fields of the answer that are used */
const cleanAnswer = {
  success: true,
  fraud_score: 12,
  country_code: 'AU',
  connection_type: 'Residential',
  vpn: false,
  active_vpn: false,
  tor: false,
  proxy: false,
  bot_status: false,
};

/** The URLs that were called, and what IPQS answers next: a Response, or an Error to throw */
const lookups: string[] = [];
let nextAnswer: Response | Error = new Response();

const answers = (body: unknown, status = 200): void => {
  nextAnswer = new Response(JSON.stringify(body), { status });
};

mock.method(globalThis, 'fetch', async (url: string) => {
  lookups.push(url);
  if (nextAnswer instanceof Error) {
    throw nextAnswer;
  }
  return nextAnswer.clone();
});

/** The clock of the test stands still until the test moves it with `mock.timers.tick` */
function useFakeClock(): void {
  mock.timers.enable({
    apis: ['Date'],
    now: 1_000_000,
  });
}

/** An address of the test: every index is another address */
const addressOf = (index: number): string => `10.${index >> 8}.${index & 255}.1`;

const throttled = (): Error => Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' });

const parameterNotFound = (): Error => Object.assign(new Error('no such parameter'), { name: 'ParameterNotFound' });

/** What the code wrote with `error` (console.error): fake-aws has replaced it, so the calls are there to read */
const errorCalls = (): { arguments: unknown[] }[] =>
  (console.error as unknown as { mock: { calls: { arguments: unknown[] }[] } }).mock.calls;

const loggedErrors = (): string[] => errorCalls().map(({ arguments: args }) => args.map(String).join(' '));

const reputationOf = (fields: Partial<IpReputation> = {}): IpReputation => ({
  fraudScore: 12,
  countryCode: 'AU',
  connectionType: 'Residential',
  flags: toIpReputation(cleanAnswer).flags,
  ...fields,
});

const withFlag = (flag: ReputationFlag): IpReputation =>
  reputationOf({
    flags: {
      ...reputationOf().flags,
      [flag]: true,
    },
  });

function configure(env: Partial<Record<(typeof EligibilityEnv)[keyof typeof EligibilityEnv], string>>): void {
  Object.assign(process.env, {
    [EligibilityEnv.FRAUD_SCORE_THRESHOLD]: '90',
    [EligibilityEnv.CACHE_SECONDS]: '0',
    [EligibilityEnv.IPQS_URL]: 'https://ipqualityscore.com/api/json/ip',
    ...env,
  });
}

interface Refusal {
  statusCode: number;
  code?: string;
  message: string;
}

/** The error the check throws: an HttpError, seen from outside */
interface RefusalError {
  statusCode: number;
  details?: { code: string };
  message: string;
}

/** What the client sees when the check refuses: the status, the code and the message */
async function refusal(sourceIp: string | undefined): Promise<Refusal> {
  const refused: Refusal | undefined = await assertEligibleToPurchase(sourceIp).then(
    () => undefined,
    (error: RefusalError) => ({
      statusCode: error.statusCode,
      code: error.details?.code,
      message: error.message,
    })
  );
  assert.ok(refused, 'The check did not refuse');
  return refused;
}
beforeEach(() => {
  clearEligibilityCache();
  lookups.length = 0;
  reads.length = 0;
  apiKeyInSsm = API_KEY;
  countriesInSsm = 'AU,NZ,GB';
  ssmError = undefined;
  ssmErrorOnlyFor = '';
  (console.error as unknown as { mock: { resetCalls: () => void } }).mock.resetCalls();
  useFreshParameterNames();
  answers(cleanAnswer);
  configure({});
});

afterEach(() => {
  mock.timers.reset();
  for (const name of [...Object.values(EligibilityEnv), ...Object.values(SsmParameter)]) {
    delete process.env[name];
  }
});

after(() => {
  mock.restoreAll();
});
describe('isAnonymised', () => {
  it('lets a clean residential address pass', () => {
    assert.equal(isAnonymised(reputationOf(), 90), false);
  });

  it('refuses every flag of the SD', () => {
    for (const flag of Object.values(ReputationFlag)) {
      assert.equal(isAnonymised(withFlag(flag), 90), true, flag);
    }
  });

  it('refuses a fraud score above the threshold and lets the threshold itself pass', () => {
    assert.equal(isAnonymised(reputationOf({ fraudScore: 90 }), 90), false);
    assert.equal(isAnonymised(reputationOf({ fraudScore: 91 }), 90), true);
  });

  it('refuses a data center, whatever the case of the value', () => {
    assert.equal(isAnonymised(reputationOf({ connectionType: 'Data Center' }), 90), true);
    assert.equal(isAnonymised(reputationOf({ connectionType: 'data center' }), 90), true);
    assert.equal(isAnonymised(reputationOf({ connectionType: 'Corporate' }), 90), false);
  });
});

describe('the list of the supported countries', () => {
  it('is read without the case, the blanks and the empty entries', () => {
    assert.deepEqual([...parseCountries(' au, NZ ,,gb ')], ['AU', 'NZ', 'GB']);
  });

  it('matches the country code of IPQS without the case', () => {
    const countries = parseCountries('AU,NZ');
    assert.equal(isCountrySupported('au', countries), true);
    assert.equal(isCountrySupported('US', countries), false);
  });
});

describe('toIpReputation', () => {
  it('takes the score, the country, the connection type and the flags', () => {
    const reputation = toIpReputation({
      ...cleanAnswer,
      fraud_score: 77,
      country_code: 'NZ',
      connection_type: 'Data Center',
      tor: true,
    });
    assert.equal(reputation.fraudScore, 77);
    assert.equal(reputation.countryCode, 'NZ');
    assert.equal(reputation.connectionType, 'Data Center');
    assert.equal(reputation.flags[ReputationFlag.TOR], true);
    assert.equal(reputation.flags[ReputationFlag.VPN], false);
  });

  it('treats a flag that IPQS leaves out as not set', () => {
    const reputation = toIpReputation({
      success: true,
      fraud_score: 0,
    });
    assert.equal(Object.values(reputation.flags).some(Boolean), false);
    assert.equal(reputation.countryCode, undefined);
  });

  it('takes a country only when it is two letters: N/A and -- are not countries', () => {
    for (const code of ['N/A', '--', 'AUS', ' ', '']) {
      const reputation = toIpReputation({
        ...cleanAnswer,
        country_code: code,
      });
      assert.equal(reputation.countryCode, undefined, code);
    }
    const lowerCase = toIpReputation({
      ...cleanAnswer,
      country_code: 'au',
    });
    assert.equal(lowerCase.countryCode, 'au');
  });

  it('ignores a connection type that is not a string', () => {
    const reputation = toIpReputation({
      ...cleanAnswer,
      connection_type: 123 as unknown as string,
    });
    assert.equal(reputation.connectionType, undefined);
  });
  it('is unusable when IPQS did not succeed or gave no fraud score: a guess would let a VPN pass', () => {
    assert.throws(
      () =>
        toIpReputation({
          success: false,
          message: 'Invalid key',
        }),
      IpqsUnavailableError
    );
    assert.throws(() => toIpReputation({ success: true }), IpqsUnavailableError);
  });
});

describe('getFraudScoreThreshold', () => {
  it('takes the threshold of the stage', () => {
    configure({ [EligibilityEnv.FRAUD_SCORE_THRESHOLD]: '50' });
    assert.equal(getFraudScoreThreshold(), 50);
  });

  it('falls back to 90 for a value that is not a positive number, or for no value', () => {
    for (const value of ['abc', '0', '-5', '', 'NaN', 'Infinity']) {
      configure({ [EligibilityEnv.FRAUD_SCORE_THRESHOLD]: value });
      assert.equal(getFraudScoreThreshold(), 90, value);
    }
    delete process.env[EligibilityEnv.FRAUD_SCORE_THRESHOLD];
    assert.equal(getFraudScoreThreshold(), 90);
  });
});
describe('assertEligibleToPurchase', () => {
  it('lets a clean address of a supported country pass', async () => {
    await assertEligibleToPurchase(IP_ADDRESS);
    assert.equal(lookups.length, 1);
    assert.ok(lookups[0]?.endsWith(`/${API_KEY}/${IP_ADDRESS}`), 'the key and the address are in the path');
  });

  it('asks the address of IPQS that the stage config gives', async () => {
    configure({ [EligibilityEnv.IPQS_URL]: 'https://ipqs.example.test/v2/ip' });
    await assertEligibleToPurchase(IP_ADDRESS);
    assert.equal(lookups[0], `https://ipqs.example.test/v2/ip/${API_KEY}/${IP_ADDRESS}`);
  });
  it('refuses a VPN with the words of PRD 2.2', async () => {
    answers({
      ...cleanAnswer,
      vpn: true,
    });
    assert.deepEqual(await refusal(IP_ADDRESS), {
      statusCode: 409,
      code: ErrorCode.VPN_OR_PROXY_DETECTED,
      message: VPN_MESSAGE,
    });
  });

  it('refuses a fraud score above the threshold of the stage', async () => {
    configure({ [EligibilityEnv.FRAUD_SCORE_THRESHOLD]: '50' });
    answers({
      ...cleanAnswer,
      fraud_score: 51,
    });
    assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.VPN_OR_PROXY_DETECTED);
  });

  it('refuses a country that is not on the list, with the words of PRD 2.2', async () => {
    answers({
      ...cleanAnswer,
      country_code: 'US',
    });
    assert.deepEqual(await refusal(IP_ADDRESS), {
      statusCode: 409,
      code: ErrorCode.COUNTRY_NOT_AVAILABLE,
      message: COUNTRY_MESSAGE,
    });
  });

  it('asks about the VPN before the country: a VPN in an unsupported country is a VPN', async () => {
    answers({
      ...cleanAnswer,
      vpn: true,
      country_code: 'US',
    });
    assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.VPN_OR_PROXY_DETECTED);
  });

  describe('when IPQS can not be asked', () => {
    const outages: [string, () => void][] = [
      ['answers with an HTTP error', () => answers({}, 500)],
      [
        'does not succeed',
        () =>
          answers({
            success: false,
            message: 'Invalid key',
          }),
      ],
      ['has no fraud score', () => answers({ success: true })],
      ['does not answer in time', () => (nextAnswer = new DOMException('timeout', 'TimeoutError'))],
      ['is not reachable', () => (nextAnswer = new TypeError('fetch failed'))],
    ];

    for (const [name, makeOutage] of outages) {
      it(`stops the test taker with a 503 when IPQS ${name}`, async () => {
        makeOutage();
        const { statusCode, code, message } = await refusal(IP_ADDRESS);
        assert.equal(statusCode, 503);
        assert.equal(code, ErrorCode.ELIGIBILITY_CHECK_UNAVAILABLE);
        assert.ok(!message.includes(API_KEY));
      });
    }

    it('stops the test taker when the request has no IP address, and asks nobody', async () => {
      assert.equal((await refusal(undefined)).statusCode, 503);
      assert.equal(lookups.length, 0);
    });

    it('stops the test taker when IPQS does not know the country', async () => {
      answers({
        ...cleanAnswer,
        country_code: '',
      });
      assert.equal((await refusal(IP_ADDRESS)).statusCode, 503);
    });
  });

  describe('the cache', () => {
    it('asks IPQS once for an address while the answer is kept', async () => {
      configure({ [EligibilityEnv.CACHE_SECONDS]: '300' });
      await assertEligibleToPurchase(IP_ADDRESS);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 1);
      await assertEligibleToPurchase('203.0.113.8');
      assert.equal(lookups.length, 2);
    });

    it('keeps nothing when the stage sets 0 seconds', async () => {
      await assertEligibleToPurchase(IP_ADDRESS);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 2);
    });

    it('does not keep a failure: the next call asks again', async () => {
      configure({ [EligibilityEnv.CACHE_SECONDS]: '300' });
      answers({}, 500);
      assert.equal((await refusal(IP_ADDRESS)).statusCode, 503);
      answers(cleanAnswer);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 2);
    });

    it('keeps the answer until the second its time is over, and not longer', async () => {
      useFakeClock();
      configure({ [EligibilityEnv.CACHE_SECONDS]: '300' });
      await assertEligibleToPurchase(IP_ADDRESS);
      mock.timers.tick(299_999);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 1);
      mock.timers.tick(1);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 2);
    });
    it('keeps a refusal too: the second call of a VPN is refused again without a new lookup', async () => {
      configure({ [EligibilityEnv.CACHE_SECONDS]: '300' });
      answers({
        ...cleanAnswer,
        vpn: true,
      });
      assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.VPN_OR_PROXY_DETECTED);
      assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.VPN_OR_PROXY_DETECTED);
      assert.equal(lookups.length, 1);
    });

    it('forgets everything when it is full, and goes on keeping new addresses', async () => {
      configure({ [EligibilityEnv.CACHE_SECONDS]: '300' });
      const addresses = Array.from({ length: MAX_CACHED_ADDRESSES }, (_, index) => addressOf(index));
      await Promise.all(addresses.map((address) => assertEligibleToPurchase(address)));
      assert.equal(lookups.length, MAX_CACHED_ADDRESSES);

      await assertEligibleToPurchase(addressOf(MAX_CACHED_ADDRESSES));
      assert.equal(lookups.length, MAX_CACHED_ADDRESSES + 1);

      await assertEligibleToPurchase(addressOf(0));
      assert.equal(lookups.length, MAX_CACHED_ADDRESSES + 2, 'the first address was forgotten');
      await assertEligibleToPurchase(addressOf(MAX_CACHED_ADDRESSES));
      assert.equal(lookups.length, MAX_CACHED_ADDRESSES + 2, 'the address that came after the clearing is kept');
    });
  });

  describe('the SSM parameters', () => {
    it('stops the test taker with a 503 when SSM is throttled', async () => {
      ssmError = throttled();
      const { statusCode, message } = await refusal(IP_ADDRESS);
      assert.equal(statusCode, 503);
      assert.ok(!message.includes('Rate exceeded'));
      assert.equal(lookups.length, 0, 'IPQS is not asked without a key');
    });

    it('stops the test taker with a 503 when only the list of the countries can not be read', async () => {
      ssmError = throttled();
      ssmErrorOnlyFor = 'eligibility/supported-countries';
      assert.equal((await refusal(IP_ADDRESS)).statusCode, 503);
      assert.equal(lookups.length, 1, 'the key was read, so IPQS was asked');
    });
    it('lets the test taker pass without the check when the key is not in SSM, and does not ask IPQS', async () => {
      ssmError = parameterNotFound();
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 0);
      assert.equal(loggedErrors().length, 1, 'the log has an error: someone must set the stage up');
      assert.ok(loggedErrors()[0]?.includes('eligibility/ipqs-api-key'));
    });

    it('lets the test taker pass when only the list of the countries is not in SSM, but still refuses a VPN', async () => {
      ssmError = parameterNotFound();
      ssmErrorOnlyFor = 'eligibility/supported-countries';
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 1, 'the key was read, so the address was checked');
      assert.equal(loggedErrors().length, 1);

      answers({
        ...cleanAnswer,
        vpn: true,
      });
      assert.equal((await refusal(addressOf(1))).code, ErrorCode.VPN_OR_PROXY_DETECTED);
    });

    it('lets the test taker pass when the key or the list is in SSM but empty', async () => {
      apiKeyInSsm = '  ';
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(lookups.length, 0);

      useFreshParameterNames();
      apiKeyInSsm = API_KEY;
      countriesInSsm = '';
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(loggedErrors().length, 2);
    });

    it('is a 500, not a pass, when SSM refuses to give a parameter: that is another mistake of the deploy', async () => {
      ssmError = Object.assign(new Error('not allowed'), { name: 'AccessDeniedException' });
      await assert.rejects(assertEligibleToPurchase(IP_ADDRESS), { name: 'AccessDeniedException' });
    });

    it('cuts the blanks and the line break of a key that was pasted by hand', async () => {
      apiKeyInSsm = `${API_KEY}\n `;
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.ok(lookups[0]?.endsWith(`/${API_KEY}/${IP_ADDRESS}`), lookups[0]);
    });

    it('reads a changed list after two minutes, and not before', async () => {
      useFakeClock();
      answers({
        ...cleanAnswer,
        country_code: 'US',
      });
      assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.COUNTRY_NOT_AVAILABLE);

      countriesInSsm = 'AU,US';
      mock.timers.tick(2 * 60 * 1000 - 1);
      assert.equal((await refusal(IP_ADDRESS)).code, ErrorCode.COUNTRY_NOT_AVAILABLE, 'the old list is still kept');

      mock.timers.tick(1);
      await assertEligibleToPurchase(IP_ADDRESS);
    });

    it('asks SSM once for the list while it is kept', async () => {
      await assertEligibleToPurchase(IP_ADDRESS);
      await assertEligibleToPurchase(IP_ADDRESS);
      assert.equal(reads.filter((name) => name.startsWith('eligibility/supported-countries')).length, 1);
    });
  });
});

const createEnrolment = (sourceIp: string | undefined = IP_ADDRESS) =>
  call(createTestTakerMeEnrolment, {
    claims,
    body: { productId: 'prod-001' },
    sourceIp,
  });

describe('POST /test-takers/v1/me/enrolments with the check', () => {
  beforeEach(async () => {
    tables.catalogue = [
      {
        pk: 'CATALOGUE',
        sk: 'PRODUCT#prod-001',
        id: 'prod-001',
        name: 'IDP English Test',
        status: 'ACTIVE',
      },
      {
        pk: 'CATALOGUE',
        sk: 'FEE#prod-001#AUS',
        productId: 'prod-001',
        country: 'AUS',
        currency: 'AUD',
        basePrice: 89,
      },
    ];
    tables['user-profiles'] = [];
    tables.enrolments = [];
    await call(createTestTakerMe, {
      claims,
      body: {
        givenName: 'Ada',
        familyName: 'Lovelace',
        dateOfBirth: '1990-01-01',
        termsAccepted: true,
        termsVersion: '2026-11',
      },
    });
  });

  it('creates the enrolment for an address that passes', async () => {
    const { status } = await createEnrolment();
    assert.equal(status, 201);
    assert.equal(tables.enrolments?.length, 1);
  });

  it('answers 409 with the code and the message, and saves nothing, for a VPN', async () => {
    answers({
      ...cleanAnswer,
      active_vpn: true,
    });
    const { status, body } = await createEnrolment();
    assert.equal(status, 409);
    assert.deepEqual(body, {
      message: VPN_MESSAGE,
      title: 'VPN or proxy detected',
      code: ErrorCode.VPN_OR_PROXY_DETECTED,
    });
    assert.equal(tables.enrolments?.length, 0);
  });

  it('answers 409 COUNTRY_NOT_AVAILABLE and saves nothing for an unsupported country', async () => {
    answers({
      ...cleanAnswer,
      country_code: 'IN',
    });
    const { status, body } = await createEnrolment();
    assert.equal(status, 409);
    assert.equal(body.code, ErrorCode.COUNTRY_NOT_AVAILABLE);
    assert.equal(tables.enrolments?.length, 0);
  });

  it('answers 503 with a message for the test taker, without the key, when IPQS has no answer', async () => {
    answers({}, 500);
    const { status, body } = await createEnrolment();
    assert.equal(status, 503);
    assert.equal(
      body.message,
      'We could not confirm test availability in your location. Please try again in a few minutes.'
    );
    assert.ok(!JSON.stringify(body).includes(API_KEY));
    assert.equal(tables.enrolments?.length, 0);
  });

  it('creates the enrolment on a stage whose SSM parameters are not made yet, without asking IPQS', async () => {
    ssmError = parameterNotFound();
    const { status } = await createEnrolment();
    assert.equal(status, 201);
    assert.equal(tables.enrolments?.length, 1);
    assert.equal(lookups.length, 0);
  });

  it('does not ask IPQS for a caller without a profile: it is a 404 anyway', async () => {
    const { status } = await call(createTestTakerMeEnrolment, {
      claims: claimsOf('sub-nobody'),
      body: { productId: 'prod-001' },
      sourceIp: IP_ADDRESS,
    });
    assert.equal(status, 404);
    assert.equal(lookups.length, 0);
  });

  it('does not ask IPQS for a product that does not exist', async () => {
    const { status } = await call(createTestTakerMeEnrolment, {
      claims,
      body: { productId: 'prod-999' },
      sourceIp: IP_ADDRESS,
    });
    assert.equal(status, 404);
    assert.equal(lookups.length, 0);
  });

  it('answers 503 when SSM is throttled', async () => {
    ssmError = Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' });
    const { status, body } = await createEnrolment();
    assert.equal(status, 503);
    assert.ok(!JSON.stringify(body).includes('Rate exceeded'));
    assert.equal(tables.enrolments?.length, 0);
  });
  it('does not use X-Forwarded-For: the caller writes it', async () => {
    await call(createTestTakerMeEnrolment, {
      claims,
      body: { productId: 'prod-001' },
      sourceIp: IP_ADDRESS,
      headers: { 'X-Forwarded-For': '198.51.100.99' },
    });
    assert.equal(lookups.length, 1);
    assert.ok(lookups[0]?.endsWith(`/${IP_ADDRESS}`));
  });
});
