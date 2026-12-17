import { SsmParameter } from '../../../shared/ssm';
import { getAuditUserId } from '../../helper/auth';
import { getEnv } from '../../helper/environment';
import { runLocally } from '../../helper/run-locally';
import { Conflict } from '../../helper/http-error';
import { getParameterValue } from '../../helper/ssm';
import {
  assertNotPaid,
  assertPurchaseLimitNotReached,
  Payment,
  PaymentProvider,
  PaymentStatus,
} from '../../models/enrolment/model';
import { listEnrolmentsOfProfile, requireEnrolmentOfProfile, updateEnrolment } from '../../models/enrolment/repository';
import { requireUserProfile } from '../../models/user-profile/repository';
import { createCheckoutSession, getCheckoutSession } from '../../payments/stripe/checkout';
import { getAllowedOrigin, restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { enrolmentPath, paymentSessionSchema } from './contract';

/** Where in the portal Stripe sends the browser after the payment. Stripe puts the id of the session into the URL */
const RETURN_PATH = '/purchase/return?session_id={CHECKOUT_SESSION_ID}';

/**
 * POST /test-takers/v1/me/enrolments/{enrolmentId}/payments: starts the payment of the signed-in user's enrolment
 * and returns what the browser needs for the embedded checkout. The amount is the price copied into the enrolment.
 * An enrolment has one open checkout: while the checkout of the call before is open, the call returns it again, so
 * the client can go on with it after a refresh. A new checkout starts only after that one expired.
 * After the payment the browser goes back to the frontend that started the checkout, when the stage allows its
 * origin: a frontend on localhost gets the browser back. Else it goes to the portal of the stage.
 * 404 for another user's enrolment, 409 when the enrolment is already paid, 409 PURCHASE_LIMIT_REACHED when the
 * user has bought too many tests since the enrolment was made: no checkout is started then.
 * The payment is PENDING until the provider reports the result to the webhook. The enrolment stays IN_PROGRESS
 * before and after the payment
 */
export const createTestTakerMeEnrolmentPayment: ApiGatewayHandler = restApiHandler(
  {
    path: enrolmentPath,
    response: paymentSessionSchema,
    summary: 'Start the payment of an enrolment (Stripe embedded checkout)',
    errors: [404, 409],
  },
  async ({ claims, path, headers }) => {
    const auditUserId = getAuditUserId(claims);
    const profile = await requireUserProfile(claims);
    const [enrolment, enrolments] = await Promise.all([
      requireEnrolmentOfProfile(path.enrolmentId, profile.id),
      listEnrolmentsOfProfile(profile.id),
    ]);
    assertNotPaid(enrolment);
    assertPurchaseLimitNotReached(enrolments);

    const { payment: startedPayment } = enrolment;
    const [startedSession, publishableKey] = await Promise.all([
      startedPayment?.checkoutSessionId ? getCheckoutSession(startedPayment.checkoutSessionId) : undefined,
      getParameterValue(SsmParameter.STRIPE_PUBLISHABLE_KEY),
    ]);
    /** Stripe has the money before its event gets to us: the payment is still PENDING here, but it is made */
    if (startedSession?.paid) {
      throw Conflict('The enrolment is already paid');
    }
    if (startedPayment && startedSession?.isOpen) {
      return {
        enrolmentId: enrolment.id,
        checkoutSessionId: startedSession.id,
        clientSecret: startedSession.clientSecret,
        publishableKey,
        status: startedPayment.status,
      };
    }

    const portalUrl = getAllowedOrigin(headers) ?? getEnv('TEST_TAKER_PORTAL_URL');
    const returnUrl = `${portalUrl}${RETURN_PATH}`;
    const session = await createCheckoutSession(enrolment, returnUrl);
    const { currency, basePrice } = enrolment.product.fee;
    const payment: Payment = {
      provider: PaymentProvider.STRIPE,
      status: PaymentStatus.PENDING,
      amount: basePrice,
      currency,
      checkoutSessionId: session.id,
      createdOn: new Date().toISOString(),
    };
    await updateEnrolment(enrolment.id, { payment }, auditUserId);
    return {
      enrolmentId: enrolment.id,
      checkoutSessionId: session.id,
      clientSecret: session.clientSecret,
      publishableKey,
      status: payment.status,
    };
  }
);

if (import.meta.main) {
  /**
   * Needs the table names, the SSM parameter names, TEST_TAKER_PORTAL_URL and the purchase limit in .env, and a
   * real user id
   */
  void runLocally(createTestTakerMeEnrolmentPayment, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
    path: { enrolmentId: '<enrolment id>' },
  });
}
