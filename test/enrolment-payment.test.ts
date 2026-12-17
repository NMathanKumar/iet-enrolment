import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../src/helper/http-error';
import {
  assertNotPaid,
  Payment,
  PaymentChange,
  paymentChanges,
  PaymentProvider,
  paymentSchema,
  PaymentStatus,
  StoredPayment,
  testWindowFrom,
} from '../src/models/enrolment/model';

/** Asserts the HttpError status, which is what the client sees */
const throwsStatus = (fn: () => unknown, statusCode: number) =>
  assert.throws(fn, (error: unknown) => error instanceof HttpError && error.statusCode === statusCode);

function paymentWith(status: PaymentStatus): Payment {
  return {
    provider: PaymentProvider.STRIPE,
    status,
    amount: 89,
    currency: 'AUD',
    checkoutSessionId: 'cs_current',
  };
}

function changeTo(status: PaymentChange['status'], checkoutSessionId = 'cs_current'): PaymentChange {
  return {
    status,
    checkoutSessionId,
    paymentIntentId: 'pi_1',
    eventId: 'evt_1',
    eventType: 'checkout.session.completed',
  };
}

/** A refused try to pay in the current checkout, reported by the event `eventId` */
function refusalWith(eventId: string): PaymentChange {
  return {
    ...changeTo(PaymentStatus.FAILED),
    eventId,
    eventType: 'payment_intent.payment_failed',
  };
}

describe('assertNotPaid', () => {
  it('lets a payment start for an enrolment with no payment, and after a pending or an expired one', () => {
    assertNotPaid({});
    for (const status of [PaymentStatus.PENDING, PaymentStatus.EXPIRED]) {
      assertNotPaid({ payment: paymentWith(status) });
    }
  });

  it('answers 409 for a paid enrolment', () => {
    const paid = { payment: paymentWith(PaymentStatus.COMPLETED) };
    throwsStatus(() => assertNotPaid(paid), 409);
  });
});

describe('paymentChanges', () => {
  const now = new Date('2026-11-17T10:00:00.000Z');
  const pending = { payment: paymentWith(PaymentStatus.PENDING) };
  const completedPayment: StoredPayment = {
    ...pending.payment,
    status: PaymentStatus.COMPLETED,
    paymentIntentId: 'pi_1',
    eventId: 'evt_1',
    eventIds: ['evt_1'],
    eventType: 'checkout.session.completed',
    receivedOn: '2026-11-17T10:00:00.000Z',
  };

  /** The window of a test bought at `now` */
  const testWindow = {
    opensOn: '2026-11-17T10:00:00.000Z',
    closesOn: '2026-12-08T10:00:00.000Z',
  };

  it('completes the payment, keeps the event and opens the test window; the enrolment is not confirmed', () => {
    assert.deepEqual(paymentChanges(pending, changeTo(PaymentStatus.COMPLETED), now), {
      payment: completedPayment,
      testWindow,
    });
  });

  it('keeps the test window that the enrolment already has', () => {
    const withWindow = {
      ...pending,
      testWindow: testWindowFrom(new Date('2026-11-01T00:00:00.000Z')),
    };
    assert.deepEqual(paymentChanges(withWindow, changeTo(PaymentStatus.COMPLETED), now), {
      payment: completedPayment,
    });
  });

  it('keeps what the payment had when it was started', () => {
    const started = {
      payment: {
        ...pending.payment,
        createdOn: '2026-11-17T09:50:00.000Z',
      },
    };
    const changed = paymentChanges(started, changeTo(PaymentStatus.COMPLETED), now)?.payment;
    assert.equal(changed?.createdOn, started.payment.createdOn);
    assert.equal(changed?.amount, 89);
  });

  it('changes only the payment when the checkout expired or a try was refused: no test window opens', () => {
    for (const status of [PaymentStatus.EXPIRED, PaymentStatus.FAILED]) {
      const changes = paymentChanges(pending, changeTo(status), now);
      assert.deepEqual(Object.keys(changes ?? {}), ['payment'], status);
      assert.equal(changes?.payment.status, status);
    }
  });

  it('ignores every report after the payment is completed', () => {
    const completed = { payment: completedPayment };
    assert.equal(paymentChanges(completed, changeTo(PaymentStatus.COMPLETED), now), undefined);
    assert.equal(paymentChanges(completed, changeTo(PaymentStatus.EXPIRED), now), undefined);
  });

  describe('a refused try to pay', () => {
    const refusal: PaymentChange = refusalWith('evt_failed');
    const failed = paymentChanges(pending, refusal, now);

    it('makes the payment FAILED and keeps the event', () => {
      assert.equal(failed?.payment?.status, PaymentStatus.FAILED);
      assert.equal(failed?.payment?.eventId, 'evt_failed');
      assert.equal(failed?.payment?.eventType, 'payment_intent.payment_failed');
    });

    it('is not an end: the same checkout can still be paid, or expire', () => {
      assert.ok(failed);
      const paid = paymentChanges(failed, changeTo(PaymentStatus.COMPLETED), now);
      const paidAfterRefusal: StoredPayment = {
        ...completedPayment,
        eventIds: ['evt_failed', 'evt_1'],
      };
      assert.deepEqual(paid, {
        payment: paidAfterRefusal,
        testWindow,
      });
      const expired = paymentChanges(failed, changeTo(PaymentStatus.EXPIRED), now);
      assert.equal(expired?.payment?.status, PaymentStatus.EXPIRED);
    });

    it('lets a new payment start', () => {
      assert.ok(failed?.payment);
      assertNotPaid({ payment: failed.payment });
    });

    it('changes nothing when it is reported after the payment was completed or the checkout expired', () => {
      const completed = { payment: completedPayment };
      assert.equal(paymentChanges(completed, refusal, now), undefined);
      const expired = { payment: paymentWith(PaymentStatus.EXPIRED) };
      assert.equal(paymentChanges(expired, refusal, now), undefined);
    });

    it('changes nothing for a refusal in an older checkout session', () => {
      const olderRefusal: PaymentChange = {
        ...refusal,
        checkoutSessionId: 'cs_old',
      };
      assert.equal(paymentChanges(pending, olderRefusal, now), undefined);
    });
  });

  describe('an event that comes again', () => {
    const refusedOnce = paymentChanges(pending, refusalWith('evt_a'), now);
    assert.ok(refusedOnce);
    const refusedTwice = paymentChanges(refusedOnce, refusalWith('evt_b'), now);
    assert.ok(refusedTwice);

    it('keeps the ids of all the events that changed the payment, the oldest first', () => {
      assert.deepEqual(refusedOnce.payment?.eventIds, ['evt_a']);
      assert.deepEqual(refusedTwice.payment?.eventIds, ['evt_a', 'evt_b']);
      assert.equal(refusedTwice.payment?.eventId, 'evt_b');
    });

    it('keeps the ids for the service only: the API does not return them', () => {
      assert.ok(refusedTwice.payment);
      const returned = paymentSchema.parse(refusedTwice.payment);
      assert.ok(!('eventIds' in returned));
      assert.equal(returned.eventId, 'evt_b');
    });

    it('changes nothing, also when it is not the last event of the payment', () => {
      assert.equal(paymentChanges(refusedTwice, refusalWith('evt_b'), now), undefined);
      assert.equal(paymentChanges(refusedTwice, refusalWith('evt_a'), now), undefined);
    });

    it('changes nothing for a payment saved before the ids were kept: it has the id of its last event', () => {
      const savedBefore = {
        payment: {
          ...paymentWith(PaymentStatus.EXPIRED),
          eventId: 'evt_expired',
        },
      };
      const again: PaymentChange = {
        ...changeTo(PaymentStatus.EXPIRED),
        eventId: 'evt_expired',
      };
      assert.equal(paymentChanges(savedBefore, again, now), undefined);
    });
  });

  it('ignores a report of another checkout session, and a report for an enrolment with no payment', () => {
    assert.equal(paymentChanges(pending, changeTo(PaymentStatus.EXPIRED, 'cs_old'), now), undefined);
    assert.equal(paymentChanges(pending, changeTo(PaymentStatus.COMPLETED, 'cs_old'), now), undefined);
    assert.equal(paymentChanges({}, changeTo(PaymentStatus.COMPLETED), now), undefined);
  });
});
