import { z } from 'zod';
import { getEnv } from '../../helper/environment';
import { log } from '../../helper/logger';
import { sendMessage } from '../../helper/sqs';
import { readReceivedEvent } from '../../payments/stripe/webhook';
import { getHeader, restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

const SIGNATURE_HEADER = 'Stripe-Signature';

/** Stripe needs only a 2xx. The body says the event was accepted, also when this service does not use it */
const webhookReceivedSchema = z
  .object({
    received: z.literal(true).describe('The event was accepted'),
  })
  .meta({
    id: 'WebhookReceived',
    description: 'The answer to a webhook call',
  });

const RECEIVED = { received: true } as const;

/**
 * TECH DEBT (MSP-2320): POST /webhooks/v1/stripe, called by Stripe with what happened to a payment. The SD gives
 * this route to the Stripe Payment Service; then this service gets the same report as PaymentChangedEvent.
 * No token: the Stripe-Signature header is checked against the raw body, 400 when it does not match.
 * The route only accepts the event: it puts the body into the queue of Stripe events and answers. The work is done
 * by the lambda behind the queue (src/payments/stripe/event-worker.ts), so Stripe gets its answer fast, and an
 * event that we fail on stays with us, not with the retries of Stripe.
 * 200 also for an event we don't act on: any other answer makes Stripe send it again for days. 500 when the event
 * could not be put into the queue, so Stripe does send it again
 */
export const postStripeWebhook: ApiGatewayHandler = restApiHandler(
  {
    response: webhookReceivedSchema,
    summary: 'Stripe webhook: the result of a payment',
  },
  async ({ rawBody, headers }) => {
    const signature = getHeader(headers, SIGNATURE_HEADER);
    const event = await readReceivedEvent(rawBody, signature);
    if (!event.isUsed) {
      return RECEIVED;
    }
    const queueUrl = getEnv('STRIPE_EVENTS_QUEUE_URL');
    await sendMessage(queueUrl, rawBody);
    log('A Stripe event is in the queue: ', event);
    return RECEIVED;
  }
);
