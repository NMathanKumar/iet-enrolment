import Stripe from 'stripe';
import { SsmParameter } from '../../../shared/ssm';
import { getParameterValue } from '../../helper/ssm';
import type { Enrolment } from '../../models/enrolment/model';

/**
 * TECH DEBT (MSP-2320): this folder is the direct integration with Stripe, and the only code that imports the
 * Stripe SDK. The SD gives Stripe to a separate Stripe Payment Service; when it exists, this folder and the
 * webhook route go away, and POST …/payments calls that service instead. Nothing outside this folder knows a
 * Stripe type, so that change stays in here
 */

/** Stripe allows 30 minutes to 24 hours. A little more than the minimum, so that a slow call is not refused */
const SESSION_LIFETIME_SECONDS = 35 * 60;
const MS_IN_SECOND = 1000;
/** Stripe takes an amount in cents. Every currency of the catalogue (AUD, USD, INR) has cents */
const CENTS_IN_ONE = 100;

/** A Stripe Checkout Session, in our own words */
export interface CheckoutSession {
  id: string;
  /** What the browser gives to Stripe.js to show the embedded checkout */
  clientSecret: string;
  /** The checkout is settled: Stripe has the money, or a promotion code took the whole price */
  paid: boolean;
  /** The checkout still takes a payment: it is not completed and not expired */
  isOpen: boolean;
  /** The enrolment it was created for (client_reference_id) */
  enrolmentId?: string;
}

let stripe: Stripe | undefined;

/** One client per lambda instance. The secret key comes from SSM, so the first call is async */
export async function getStripe(): Promise<Stripe> {
  if (!stripe) {
    const secretKey: string = await getParameterValue(SsmParameter.STRIPE_SECRET_KEY);
    stripe = new Stripe(secretKey);
  }
  return stripe;
}

/**
 * A new embedded checkout for the price that was copied into the enrolment: the client never names an amount.
 * The enrolment id goes with the session, so its events lead back to the enrolment. Card only (SD). The checkout
 * has a field for a promotion code of the Stripe account. After the payment Stripe sends the browser to `returnUrl`
 */
export async function createCheckoutSession(
  enrolment: Pick<Enrolment, 'id' | 'product' | 'userProfile'>,
  returnUrl: string
): Promise<CheckoutSession> {
  const { id: enrolmentId, product, userProfile } = enrolment;
  const { currency, basePrice } = product.fee;
  const expiresAt: number = Math.floor(Date.now() / MS_IN_SECOND) + SESSION_LIFETIME_SECONDS;
  const client: Stripe = await getStripe();
  const session = await client.checkout.sessions.create({
    ui_mode: 'embedded_page',
    mode: 'payment',
    allowed_payment_method_types: ['card'],
    allow_promotion_codes: true,
    client_reference_id: enrolmentId,
    customer_email: userProfile.email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: currency.toLowerCase(),
          unit_amount: toCents(basePrice),
          product_data: { name: product.name },
        },
      },
    ],
    expires_at: expiresAt,
    return_url: returnUrl,
  });
  return toCheckoutSession(session);
}

export async function getCheckoutSession(id: string): Promise<CheckoutSession> {
  const client: Stripe = await getStripe();
  const session = await client.checkout.sessions.retrieve(id);
  return toCheckoutSession(session);
}

/**
 * The checkout session that a payment intent was made in, or undefined for a payment made outside a checkout.
 * A checkout of ours makes one payment intent, so the first session of the list is the only one
 */
export async function findCheckoutSessionOfPaymentIntent(
  paymentIntentId: string
): Promise<CheckoutSession | undefined> {
  const client: Stripe = await getStripe();
  const { data } = await client.checkout.sessions.list({
    payment_intent: paymentIntentId,
    limit: 1,
  });
  const session: Stripe.Checkout.Session | undefined = data[0];
  return session && toCheckoutSession(session);
}

function toCheckoutSession(session: Stripe.Checkout.Session): CheckoutSession {
  return {
    id: session.id,
    clientSecret: session.client_secret ?? '',
    paid: isSettled(session),
    isOpen: session.status === 'open',
    enrolmentId: session.client_reference_id ?? undefined,
  };
}

/**
 * Stripe has the money, or there was nothing to pay: a promotion code of 100% takes the whole price, and Stripe
 * then completes the checkout with `no_payment_required` and without a payment intent. An open checkout is never
 * settled, whatever its payment status says
 */
export function isSettled({
  status,
  payment_status,
}: Pick<Stripe.Checkout.Session, 'status' | 'payment_status'>): boolean {
  if (payment_status === 'paid') {
    return true;
  }
  return status === 'complete' && payment_status === 'no_payment_required';
}

/** 89 → 8900. Rounded, because 19.99 * 100 is not a whole number in JavaScript */
export function toCents(amount: number): number {
  return Math.round(amount * CENTS_IN_ONE);
}
