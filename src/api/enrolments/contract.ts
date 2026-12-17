import { z } from 'zod';
import { enrolmentStatusSchema, paymentStatusSchema } from '../../models/enrolment/model';

/** Body of POST /test-takers/v1/me/enrolments. The user comes from the token */
export const createEnrolmentBody = z.strictObject({
  /** Id from GET /public/v1/products */
  productId: z.string().min(1).max(64),
});

/** Path of the routes of one enrolment: …/enrolments/{enrolmentId}/… */
export const enrolmentPath = z.strictObject({
  enrolmentId: z.uuid(),
});

/**
 * What POST …/payments returns: all the browser needs to show the embedded checkout of the payment provider.
 * The same fields as in the prototype (envoy-enrolment-ms), without its paymentId: nothing reads it
 */
export const paymentSessionSchema = z
  .object({
    enrolmentId: z.uuid().describe('The enrolment the payment is for'),
    checkoutSessionId: z.string().describe('Id of the checkout session at Stripe'),
    clientSecret: z.string().describe('The secret of the checkout session, for Stripe.js'),
    publishableKey: z.string().describe('The publishable key of the Stripe account, for Stripe.js'),
    status: paymentStatusSchema,
  })
  .meta({
    id: 'PaymentSession',
    description: 'A started payment of an enrolment',
  });

/** Body of PATCH /development/v1/enrolments/{enrolmentId}/status. Any status can follow any other */
export const updateEnrolmentStatusBody = z.strictObject({
  status: enrolmentStatusSchema,
});
