import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type Stripe from 'stripe';
import { PaymentStatus } from '../src/models/enrolment/model';
import { isSettled, toCents } from '../src/payments/stripe/checkout';
import { toFailedPaymentReport, toPaymentReport } from '../src/payments/stripe/webhook';

/** A Stripe event with only the fields toPaymentReport reads */
function stripeEvent(type: string, object: object): Stripe.Event {
  return {
    id: 'evt_1',
    type,
    data: { object },
  } as unknown as Stripe.Event;
}

describe('toCents', () => {
  it('turns the prices of the catalogue into cents', () => {
    assert.equal(toCents(89), 8900);
    assert.equal(toCents(69), 6900);
    assert.equal(toCents(7580), 758000);
  });

  it('gives a whole number for a price with cents', () => {
    assert.equal(toCents(19.99), 1999);
    assert.equal(toCents(0.1 + 0.2), 30);
  });
});

/** A checkout session with only the fields isSettled reads */
const settled = (
  status: Stripe.Checkout.Session['status'],
  paymentStatus: Stripe.Checkout.Session['payment_status']
): boolean =>
  isSettled({
    status,
    payment_status: paymentStatus,
  });

describe('isSettled', () => {
  it('is settled when Stripe has the money', () => {
    assert.equal(settled('complete', 'paid'), true);
  });

  it('is settled when a promotion code took the whole price and the checkout is complete', () => {
    assert.equal(settled('complete', 'no_payment_required'), true);
  });

  it('is not settled while the checkout is open or expired, or the payment is not made', () => {
    assert.equal(settled('open', 'no_payment_required'), false);
    assert.equal(settled('expired', 'no_payment_required'), false);
    assert.equal(settled('open', 'unpaid'), false);
    assert.equal(settled('complete', 'unpaid'), false);
  });
});

describe('toPaymentReport', () => {
  const session = {
    id: 'cs_1',
    client_reference_id: 'enrolment-1',
    payment_intent: 'pi_1',
  };

  it('reports a completed checkout for the enrolment of its client_reference_id', () => {
    assert.deepEqual(toPaymentReport(stripeEvent('checkout.session.completed', session)), {
      enrolmentId: 'enrolment-1',
      change: {
        status: PaymentStatus.COMPLETED,
        checkoutSessionId: 'cs_1',
        paymentIntentId: 'pi_1',
        eventId: 'evt_1',
        eventType: 'checkout.session.completed',
      },
    });
  });

  it('reports a checkout completed with a promotion code of 100%: nothing was paid, so there is no payment intent', () => {
    const free = {
      ...session,
      payment_intent: null,
    };
    assert.deepEqual(toPaymentReport(stripeEvent('checkout.session.completed', free)), {
      enrolmentId: 'enrolment-1',
      change: {
        status: PaymentStatus.COMPLETED,
        checkoutSessionId: 'cs_1',
        paymentIntentId: undefined,
        eventId: 'evt_1',
        eventType: 'checkout.session.completed',
      },
    });
  });

  it('reports an expired checkout: no payment was made, so there is no payment intent', () => {
    const expired = {
      ...session,
      payment_intent: null,
    };
    assert.deepEqual(toPaymentReport(stripeEvent('checkout.session.expired', expired)), {
      enrolmentId: 'enrolment-1',
      change: {
        status: PaymentStatus.EXPIRED,
        checkoutSessionId: 'cs_1',
        paymentIntentId: undefined,
        eventId: 'evt_1',
        eventType: 'checkout.session.expired',
      },
    });
  });

  it('reports nothing for an event we do not act on, or a session that names no enrolment', () => {
    assert.equal(toPaymentReport(stripeEvent('payment_intent.payment_failed', { id: 'pi_1' })), undefined);
    assert.equal(toPaymentReport(stripeEvent('charge.refunded', {})), undefined);
    const noEnrolment = {
      ...session,
      client_reference_id: null,
    };
    assert.equal(toPaymentReport(stripeEvent('checkout.session.completed', noEnrolment)), undefined);
  });
});

describe('toFailedPaymentReport', () => {
  const failed = stripeEvent('payment_intent.payment_failed', {
    id: 'pi_1',
    last_payment_error: {
      code: 'card_declined',
      decline_code: 'stolen_card',
    },
  }) as Stripe.PaymentIntentPaymentFailedEvent;
  const session = {
    id: 'cs_1',
    enrolmentId: 'enrolment-1',
  };

  it('reports a refused payment for the enrolment of its checkout session', () => {
    assert.deepEqual(toFailedPaymentReport(failed, session), {
      enrolmentId: 'enrolment-1',
      change: {
        status: PaymentStatus.FAILED,
        checkoutSessionId: 'cs_1',
        paymentIntentId: 'pi_1',
        eventId: 'evt_1',
        eventType: 'payment_intent.payment_failed',
      },
    });
  });

  it('keeps no reason of the refusal: the checkout shows it to the payer', () => {
    const report = toFailedPaymentReport(failed, session);
    assert.ok(!JSON.stringify(report).includes('card_declined'));
    assert.ok(!JSON.stringify(report).includes('stolen_card'));
  });

  it('reports nothing for a payment that was not made in a checkout of ours', () => {
    assert.equal(toFailedPaymentReport(failed, undefined), undefined);
    assert.equal(toFailedPaymentReport(failed, { id: 'cs_other' }), undefined);
  });
});
