import { call, claimsOf, queue, tables } from './helpers/fake-aws';
import assert from 'node:assert/strict';
import { before, beforeEach, describe, it, mock } from 'node:test';
import type { SQSEvent } from 'aws-lambda';
import type Stripe from 'stripe';
import { createTestTakerMeEnrolmentPayment } from '../src/api/enrolments/post-payment';
import { createTestTakerMeEnrolment } from '../src/api/enrolments/post';
import { createTestTakerMe } from '../src/api/test-takers/post';
import { postStripeWebhook } from '../src/api/webhooks/post-stripe';
import { onEnrolmentAcknowledged } from '../src/events/enrolment-acknowledged';
import { onIdentityVerificationChanged } from '../src/events/identity-verification-changed';
import { getStripe } from '../src/payments/stripe/checkout';
import { processStripeEvents } from '../src/payments/stripe/event-worker';

const claims = claimsOf('sub-ada');
/** What the fake SSM answers for the signing secret of the webhook */
const SIGNING_SECRET = 'value of stripe/webhook-signing-secret';

type Session = Pick<Stripe.Checkout.Session, 'id' | 'client_secret' | 'status' | 'payment_status'> & {
  client_reference_id: string | null;
};

/** The checkout sessions of the fake Stripe, by id */
let sessions: Record<string, Session> = {};
let stripe: Stripe;
let enrolmentId: string;

/** A Stripe event as the webhook gets it and as the queue keeps it */
const stripeEvent = (id: string, type: string, object: object): string =>
  JSON.stringify({
    id,
    type,
    data: { object },
  });

const completedEvent = (id = 'evt_completed'): string =>
  stripeEvent(id, 'checkout.session.completed', {
    id: 'cs_1',
    client_reference_id: enrolmentId,
    payment_intent: 'pi_1',
  });

/** A batch of the queue with these message bodies */
const batchOf = (...bodies: string[]): SQSEvent =>
  ({
    Records: bodies.map((body, index) => ({
      messageId: `message-${index}`,
      body,
    })),
  }) as SQSEvent;

const startPayment = (headers = {}) =>
  call(createTestTakerMeEnrolmentPayment, {
    claims,
    path: { enrolmentId },
    headers,
  });

interface SavedEnrolment {
  status: string;
  payment: { status: string };
  testWindow?: object;
  acknowledgement?: { testUrl: string };
  identityVerification?: object;
  modifiedBy: string;
}

const savedEnrolment = () => tables.enrolments[0] as unknown as SavedEnrolment;

before(async () => {
  stripe = await getStripe();
  mock.method(stripe.checkout.sessions, 'create', async ({ client_reference_id }: { client_reference_id: string }) => {
    const id = `cs_${Object.keys(sessions).length + 1}`;
    sessions[id] = {
      id,
      client_secret: `secret of ${id}`,
      status: 'open',
      payment_status: 'unpaid',
      client_reference_id,
    };
    return sessions[id];
  });
  mock.method(stripe.checkout.sessions, 'retrieve', async (id: string) => sessions[id]);
  mock.method(stripe.checkout.sessions, 'list', async () => ({ data: Object.values(sessions).slice(0, 1) }));
});

beforeEach(async () => {
  sessions = {};
  queue.length = 0;
  tables['user-profiles'] = [];
  tables.enrolments = [];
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
  const { body } = await call(createTestTakerMeEnrolment, {
    claims,
    body: { productId: 'prod-001' },
  });
  enrolmentId = body.id;
});

describe('POST …/payments', () => {
  it('starts a checkout for the price of the enrolment and saves a PENDING payment', async () => {
    const { status, body } = await startPayment();
    assert.equal(status, 200);
    assert.deepEqual(body, {
      enrolmentId,
      checkoutSessionId: 'cs_1',
      clientSecret: 'secret of cs_1',
      publishableKey: 'value of stripe/publishable-key',
      status: 'PENDING',
    });
    assert.equal(savedEnrolment().payment.status, 'PENDING');
  });

  it('returns the open checkout again, and starts a new one after it expired', async () => {
    await startPayment();
    assert.equal((await startPayment()).body.checkoutSessionId, 'cs_1');
    sessions.cs_1.status = 'expired';
    assert.equal((await startPayment()).body.checkoutSessionId, 'cs_2');
  });

  it('answers 409 when Stripe has the money, also before its event came', async () => {
    await startPayment();
    sessions.cs_1.payment_status = 'paid';
    assert.equal((await startPayment()).status, 409);
  });
});

const callWebhook = (rawBody: string, signature?: string) =>
  call(postStripeWebhook, {
    rawBody,
    headers: signature ? { 'stripe-signature': signature } : {},
  });
const signed = (payload: string): string =>
  stripe.webhooks.generateTestHeaderString({
    payload,
    secret: SIGNING_SECRET,
  });

describe('POST /webhooks/v1/stripe', () => {
  it('puts an event with a right signature into the queue', async () => {
    const event = completedEvent();
    const { status, body } = await callWebhook(event, signed(event));
    assert.equal(status, 200);
    assert.deepEqual(body, { received: true });
    assert.deepEqual(queue, [event]);
  });

  it('accepts an event it does not act on, and keeps it out of the queue', async () => {
    const event = stripeEvent('evt_other', 'customer.created', {});
    assert.equal((await callWebhook(event, signed(event))).status, 200);
    assert.deepEqual(queue, []);
  });

  it('answers 400 without a signature and for a signature of another body', async () => {
    const event = completedEvent();
    assert.equal((await callWebhook(event)).status, 400);
    assert.equal((await callWebhook(event, signed('another body'))).status, 400);
    assert.deepEqual(queue, []);
  });
});

describe('processStripeEvents', () => {
  it('completes the payment that Stripe confirms, and opens the test window', async () => {
    await startPayment();
    sessions.cs_1.payment_status = 'paid';
    const { batchItemFailures } = await processStripeEvents(batchOf(completedEvent()));
    assert.deepEqual(batchItemFailures, []);
    assert.equal(savedEnrolment().payment.status, 'COMPLETED');
    assert.ok(savedEnrolment().testWindow);
    assert.equal((await startPayment()).status, 409);
  });

  it('ignores a completed checkout that Stripe does not confirm', async () => {
    await startPayment();
    await processStripeEvents(batchOf(completedEvent()));
    assert.equal(savedEnrolment().payment.status, 'PENDING');
  });

  it('saves a refused try to pay: the session is found by the payment intent', async () => {
    await startPayment();
    const refused = stripeEvent('evt_failed', 'payment_intent.payment_failed', { id: 'pi_1' });
    await processStripeEvents(batchOf(refused));
    assert.equal(savedEnrolment().payment.status, 'FAILED');
  });

  it('ignores an event of an unknown enrolment and an event that says nothing about a payment', async () => {
    const unknown = stripeEvent('evt_expired', 'checkout.session.expired', {
      id: 'cs_9',
      client_reference_id: 'd68d5a42-05f5-4b3f-a6b3-2a64b7a83cdc',
    });
    const other = stripeEvent('evt_other', 'customer.created', {});
    const { batchItemFailures } = await processStripeEvents(batchOf(unknown, other));
    assert.deepEqual(batchItemFailures, []);
  });

  it('names only the failed messages of a batch', async () => {
    await startPayment();
    const { batchItemFailures } = await processStripeEvents(batchOf('not JSON', completedEvent()));
    assert.deepEqual(batchItemFailures, [{ itemIdentifier: 'message-0' }]);
  });
});

const acknowledge = (externalSystemId: string) =>
  onEnrolmentAcknowledged({
    id: 'event-1',
    source: 'speak-now',
    detail: {
      metadata: {
        eventId: 'event-1',
        eventType: 'EnrolmentAcknowledged',
        source: 'speak-now',
        resourceId: 'sn-1',
        eventDateTime: 1796212043,
      },
      payload: {
        externalSystemId,
        id: 'sn-1',
        testUrl: 'https://test.speaknow.co/t/1',
      },
    },
  } as never);

describe('onEnrolmentAcknowledged', () => {
  it('confirms a paid enrolment and saves the link of the test', async () => {
    await startPayment();
    sessions.cs_1.payment_status = 'paid';
    await processStripeEvents(batchOf(completedEvent()));
    await acknowledge(enrolmentId);
    assert.equal(savedEnrolment().status, 'CONFIRMED');
    assert.equal(savedEnrolment().acknowledgement?.testUrl, 'https://test.speaknow.co/t/1');
  });

  it('leaves an enrolment that is not paid as it is', async () => {
    await acknowledge(enrolmentId);
    assert.equal(savedEnrolment().status, 'IN_PROGRESS');
  });

  it('fails for an unknown enrolment and for an event that does not match the contract', async () => {
    await assert.rejects(acknowledge('d68d5a42-05f5-4b3f-a6b3-2a64b7a83cdc'), /unknown enrolment/);
    await assert.rejects(onEnrolmentAcknowledged({ detail: {} } as never));
  });
});

const reportAttempt = (toEnrolmentId: string, status: string, createdOn: string) =>
  onIdentityVerificationChanged({
    id: 'event-2',
    source: 'iet-identity-verification-ms',
    detail: {
      metadata: {
        eventId: 'event-2',
        eventType: 'IdentityVerificationChanged',
      },
      payload: {
        id: '7f3c2a10-9b6e-4d21-8a44-0c91e2b7d655',
        enrolmentId: toEnrolmentId,
        status,
        reasonCode: status === 'VERIFIED' ? '' : 'FACE_NOT_MATCHED',
        createdOn,
      },
    },
  } as never);

describe('onIdentityVerificationChanged', () => {
  it('saves the last attempt on the enrolment, and not an older one that comes late', async () => {
    await reportAttempt(enrolmentId, 'VERIFIED', '2026-09-28T01:15:00.000Z');
    await reportAttempt(enrolmentId, 'FAILED', '2026-09-28T01:10:00.000Z');
    assert.deepEqual(savedEnrolment().identityVerification, {
      id: '7f3c2a10-9b6e-4d21-8a44-0c91e2b7d655',
      status: 'VERIFIED',
      createdOn: '2026-09-28T01:15:00.000Z',
    });
    assert.equal(savedEnrolment().modifiedBy, 'identity-verification');
  });

  it('fails for an unknown enrolment and for an event that does not match the contract', async () => {
    const unknown = reportAttempt('d68d5a42-05f5-4b3f-a6b3-2a64b7a83cdc', 'VERIFIED', '2026-09-28T01:15:00.000Z');
    await assert.rejects(unknown, /unknown enrolment/);
    await assert.rejects(onIdentityVerificationChanged({ detail: {} } as never));
  });
});
