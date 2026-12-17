import Stripe from 'stripe';
import { SsmParameter } from '../../../shared/ssm';
import { BadRequest } from '../../helper/http-error';
import { getParameterValue } from '../../helper/ssm';
import { PaymentChange, PaymentStatus } from '../../models/enrolment/model';
import { CheckoutSession, findCheckoutSessionOfPaymentIntent, getStripe } from './checkout';

/** TECH DEBT (MSP-2320): part of the direct Stripe integration, see ./checkout.ts */

/**
 * The Stripe events this service acts on. The webhook in Stripe must send these, see the README, "Adding the
 * webhook in Stripe". Any other event is answered and dropped
 */
export const StripeEventType = {
  CHECKOUT_COMPLETED: 'checkout.session.completed',
  CHECKOUT_EXPIRED: 'checkout.session.expired',
  /** A refused try to pay, e.g. a declined card. The checkout stays open */
  PAYMENT_FAILED: 'payment_intent.payment_failed',
} as const;

export type StripeEventType = (typeof StripeEventType)[keyof typeof StripeEventType];

const USED_EVENT_TYPES = new Set<string>(Object.values(StripeEventType));

/** A Stripe event that passed the signature check, in our own words */
export interface ReceivedEvent {
  id: string;
  type: string;
  /** This service acts on events of this type */
  isUsed: boolean;
}

/** What a Stripe event says about the payment of an enrolment */
export interface PaymentReport {
  enrolmentId: string;
  change: PaymentChange;
}

/**
 * The event of a webhook call. The signature is checked against the body as Stripe sent it, with the signing
 * secret of our webhook: 400 when it does not match, so a made-up event never reaches the queue (SD risk R03)
 */
export async function readReceivedEvent(rawBody: string, signature: string | undefined): Promise<ReceivedEvent> {
  if (!signature) {
    throw BadRequest('No Stripe-Signature header');
  }
  const [client, signingSecret] = await Promise.all([
    getStripe(),
    getParameterValue(SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET),
  ]);
  const { id, type }: Stripe.Event = verifiedEvent(client, rawBody, signature, signingSecret);
  return {
    id,
    type,
    isUsed: USED_EVENT_TYPES.has(type),
  };
}

function verifiedEvent(client: Stripe, rawBody: string, signature: string, signingSecret: string): Stripe.Event {
  try {
    return client.webhooks.constructEvent(rawBody, signature, signingSecret);
  } catch {
    throw BadRequest('The Stripe signature does not match the body');
  }
}

/**
 * The payment report of an event, or undefined for an event that says nothing about an enrolment.
 * A refused payment names no checkout session, so Stripe is asked for the session of its payment intent
 */
export async function readPaymentReport(event: Stripe.Event): Promise<PaymentReport | undefined> {
  if (event.type !== StripeEventType.PAYMENT_FAILED) {
    return toPaymentReport(event);
  }
  const session = await findCheckoutSessionOfPaymentIntent(event.data.object.id);
  return toFailedPaymentReport(event, session);
}

/**
 * A completed checkout and an expired one. Both carry the enrolment id as client_reference_id, where
 * createCheckoutSession put it. A session without it is not ours
 */
export function toPaymentReport(event: Stripe.Event): PaymentReport | undefined {
  switch (event.type) {
    case StripeEventType.CHECKOUT_COMPLETED:
      return ofCheckoutSession(event, event.data.object, PaymentStatus.COMPLETED);
    case StripeEventType.CHECKOUT_EXPIRED:
      return ofCheckoutSession(event, event.data.object, PaymentStatus.EXPIRED);
    default:
      return undefined;
  }
}

/**
 * A refused try to pay in the checkout `session` (a declined card). Nothing for a payment that was not made in a
 * checkout of ours. The reason of the refusal is not kept: the checkout shows it to the payer
 */
export function toFailedPaymentReport(
  event: Stripe.PaymentIntentPaymentFailedEvent,
  session: Pick<CheckoutSession, 'id' | 'enrolmentId'> | undefined
): PaymentReport | undefined {
  if (!session?.enrolmentId) {
    return undefined;
  }
  return {
    enrolmentId: session.enrolmentId,
    change: {
      status: PaymentStatus.FAILED,
      checkoutSessionId: session.id,
      paymentIntentId: event.data.object.id,
      eventId: event.id,
      eventType: event.type,
    },
  };
}

function ofCheckoutSession(
  event: Pick<Stripe.Event, 'id' | 'type'>,
  session: Stripe.Checkout.Session,
  status: PaymentChange['status']
): PaymentReport | undefined {
  const enrolmentId: string | null = session.client_reference_id;
  if (!enrolmentId) {
    return undefined;
  }
  const paymentIntent = session.payment_intent;
  const paymentIntentId: string | undefined = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
  return {
    enrolmentId,
    change: {
      status,
      checkoutSessionId: session.id,
      paymentIntentId,
      eventId: event.id,
      eventType: event.type,
    },
  };
}
