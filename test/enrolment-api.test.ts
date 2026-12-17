import { call, claimsOf, tables } from './helpers/fake-aws';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { getTestTakerMeEnrolments } from '../src/api/enrolments/get';
import { patchTestTakerMeEnrolmentCheckInDetails } from '../src/api/enrolments/patch-check-in-details';
import { patchEnrolmentStatus } from '../src/api/enrolments/patch-status';
import { createTestTakerMeEnrolment } from '../src/api/enrolments/post';
import { getHealth } from '../src/api/health/get';
import { getProducts } from '../src/api/products/get';
import { createTestTakerMe } from '../src/api/test-takers/post';
import { handler as logIntegrationEvent } from '../src/events/integration-event-logger';
import { runLocally } from '../src/helper/run-locally';

const claims = claimsOf('sub-ada');
const UNKNOWN_ENROLMENT = 'd68d5a42-05f5-4b3f-a6b3-2a64b7a83cdc';

/** The catalogue as it is written by hand: an active product with two prices and an inactive one */
const catalogue = [
  {
    pk: 'CATALOGUE',
    sk: 'PRODUCT#prod-001',
    id: 'prod-001',
    name: 'IDP English Test',
    status: 'ACTIVE',
  },
  {
    pk: 'CATALOGUE',
    sk: 'PRODUCT#prod-002',
    id: 'prod-002',
    name: 'Old test',
    status: 'INACTIVE',
  },
  {
    pk: 'CATALOGUE',
    sk: 'FEE#prod-001#AUS',
    productId: 'prod-001',
    country: 'AUS',
    currency: 'AUD',
    basePrice: 89,
  },
  {
    pk: 'CATALOGUE',
    sk: 'FEE#prod-001#USA',
    productId: 'prod-001',
    country: 'USA',
    currency: 'USD',
    basePrice: 69,
  },
];

async function createProfile(profileClaims = claims): Promise<void> {
  await call(createTestTakerMe, {
    claims: profileClaims,
    body: {
      givenName: 'Ada',
      familyName: 'Lovelace',
      dateOfBirth: '1990-01-01',
      termsAccepted: true,
      termsVersion: '2026-11',
    },
  });
}

const createEnrolment = (enrolmentClaims = claims) =>
  call(createTestTakerMeEnrolment, {
    claims: enrolmentClaims,
    body: { productId: 'prod-001' },
  });

beforeEach(() => {
  tables.catalogue = [...catalogue];
  tables['user-profiles'] = [];
  tables.enrolments = [];
});

describe('GET /public/v1/products and /public/v1/health', () => {
  it('returns the active products with their prices', async () => {
    const { status, body } = await call(getProducts);
    assert.equal(status, 200);
    assert.equal(body.length, 1);
    assert.equal(body[0].id, 'prod-001');
    assert.deepEqual(
      body[0].fees.map((fee: { country: string }) => fee.country),
      ['AUS', 'USA']
    );
  });

  it('says that the service is alive', async () => {
    const { status, body } = await call(getHealth);
    assert.equal(status, 200);
    assert.equal(body.status, 'ok');
  });
});

describe('the enrolment routes', () => {
  it('creates an IN_PROGRESS enrolment with copies of the profile and of the price for AUS', async () => {
    await createProfile();
    const { status, body } = await createEnrolment();
    assert.equal(status, 201);
    assert.equal(body.status, 'IN_PROGRESS');
    assert.equal(body.userProfile.givenName, 'Ada');
    assert.deepEqual(body.product.fee, {
      country: 'AUS',
      currency: 'AUD',
      basePrice: 89,
    });
  });

  it('answers 404 without a profile and for a product that is unknown or not active', async () => {
    assert.equal((await createEnrolment()).status, 404);
    await createProfile();
    const responses = await Promise.all(
      ['prod-002', 'prod-404'].map((productId) =>
        call(createTestTakerMeEnrolment, {
          claims,
          body: { productId },
        })
      )
    );
    assert.deepEqual(
      responses.map(({ status }) => status),
      [404, 404]
    );
  });

  it('lists only my enrolments, the newest first; an empty list without a profile', async () => {
    assert.deepEqual((await call(getTestTakerMeEnrolments, { claims })).body, []);
    await createProfile();
    await createProfile(claimsOf('sub-eve'));
    const { body: first } = await createEnrolment();
    await createEnrolment(claimsOf('sub-eve'));
    tables.enrolments[0].enrolmentDateTime = '2026-01-01T00:00:00.000Z';
    const { body: second } = await createEnrolment();
    const { body } = await call(getTestTakerMeEnrolments, { claims });
    assert.deepEqual(
      body.map((enrolment: { id: string }) => enrolment.id),
      [second.id, first.id]
    );
  });

  it('saves the check-in answers of my enrolment; 404 for an unknown one and for one of another user', async () => {
    await createProfile();
    await createProfile(claimsOf('sub-eve'));
    const { body: mine } = await createEnrolment();
    const { body: theirs } = await createEnrolment(claimsOf('sub-eve'));
    const answers = {
      countryOfResidence: 'AUS',
      firstLanguage: 'en',
      yearsOfEnglishEducation: 12,
      resultCountry: 'USA',
    };
    const patch = (enrolmentId: string) =>
      call(patchTestTakerMeEnrolmentCheckInDetails, {
        claims,
        path: { enrolmentId },
        body: answers,
      });
    const saved = await patch(mine.id);
    assert.deepEqual(saved.body.checkInDetails, answers);
    assert.equal(saved.body.modifiedBy, 'pool-1:sub-ada');
    assert.equal((await patch(theirs.id)).status, 404);
    assert.equal((await patch(UNKNOWN_ENROLMENT)).status, 404);
  });

  it('sets a status by the development route: the first CONFIRMED opens the test window', async () => {
    await createProfile();
    const { body: enrolment } = await createEnrolment();
    const { body } = await call(patchEnrolmentStatus, {
      path: { enrolmentId: enrolment.id },
      body: { status: 'CONFIRMED' },
    });
    assert.equal(body.status, 'CONFIRMED');
    assert.ok(body.testWindow.closesOn > body.testWindow.opensOn);
    assert.equal(body.modifiedBy, 'development');
  });
});

describe('the helpers of a lambda', () => {
  it('runs a handler by hand with the parts of a request', async () => {
    await runLocally(getHealth);
    await createProfile();
    await runLocally(createTestTakerMeEnrolment, {
      claims,
      body: { productId: 'prod-001' },
    });
    assert.equal(tables.enrolments.length, 1);
  });

  it('logs an event of the integration bus', async () => {
    await logIntegrationEvent({
      id: 'event-1',
      source: 'iet-enrolment-ms',
      'detail-type': 'EnrolmentChanged',
      time: '2026-12-02T10:00:00Z',
      detail: {},
    } as never);
  });
});
