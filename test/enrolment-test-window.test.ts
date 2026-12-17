import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  acknowledgementChanges,
  EnrolmentStatus,
  paymentChanges,
  PaymentProvider,
  PaymentStatus,
  statusChanges,
  testWindowFrom,
} from '../src/models/enrolment/model';

describe('testWindowFrom', () => {
  it('opens at the purchase and closes 21 days later, to the millisecond', () => {
    assert.deepEqual(testWindowFrom(new Date('2026-11-13T10:15:30.123Z')), {
      opensOn: '2026-11-13T10:15:30.123Z',
      closesOn: '2026-12-04T10:15:30.123Z',
    });
  });

  it('crosses the end of a month and of a year', () => {
    assert.equal(testWindowFrom(new Date('2026-12-20T00:00:00.000Z')).closesOn, '2027-01-10T00:00:00.000Z');
    assert.equal(testWindowFrom(new Date('2028-02-20T00:00:00.000Z')).closesOn, '2028-03-12T00:00:00.000Z');
  });
});

describe('statusChanges', () => {
  const now = new Date('2026-11-13T10:00:00.000Z');
  const window = testWindowFrom(new Date('2026-11-01T00:00:00.000Z'));

  it('opens the test window when an enrolment that has none is confirmed', () => {
    assert.deepEqual(statusChanges({}, EnrolmentStatus.CONFIRMED, now), {
      status: EnrolmentStatus.CONFIRMED,
      testWindow: testWindowFrom(now),
    });
  });

  it('does not open a window for the other statuses', () => {
    assert.equal(statusChanges({}, EnrolmentStatus.IN_PROGRESS, now).testWindow, undefined);
    assert.equal(statusChanges({}, EnrolmentStatus.COMPLETED, now).testWindow, undefined);
  });

  it('does not touch the window that is already there, whatever the new status', () => {
    for (const status of Object.values(EnrolmentStatus)) {
      assert.deepEqual(statusChanges({ testWindow: window }, status, now), { status }, status);
    }
  });
});

describe('the test window of a purchase', () => {
  const paidOn = new Date('2026-11-13T10:00:00.000Z');
  const acknowledgedOn = new Date('2026-11-15T08:00:00.000Z');
  const pending = {
    status: EnrolmentStatus.IN_PROGRESS,
    payment: {
      provider: PaymentProvider.STRIPE,
      status: PaymentStatus.PENDING,
      amount: 89,
      currency: 'AUD',
      checkoutSessionId: 'cs_1',
    },
  };
  const completion = {
    status: PaymentStatus.COMPLETED,
    checkoutSessionId: 'cs_1',
    eventId: 'evt_1',
    eventType: 'checkout.session.completed',
  };
  const answer = { testUrl: 'https://test.example.com/t/1' };

  it('opens at the payment, and the acknowledgement of SpeakNow does not move it', () => {
    const paid = {
      ...pending,
      ...paymentChanges(pending, completion, paidOn),
    };
    assert.equal(paid.status, EnrolmentStatus.IN_PROGRESS);
    assert.deepEqual(paid.testWindow, testWindowFrom(paidOn));
    const confirmed = {
      ...paid,
      ...acknowledgementChanges(paid, answer, acknowledgedOn),
    };
    assert.equal(confirmed.status, EnrolmentStatus.CONFIRMED);
    assert.deepEqual(confirmed.testWindow, testWindowFrom(paidOn));
  });
});
