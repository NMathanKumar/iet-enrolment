import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import type Stripe from 'stripe';
import { error, log, warn } from '../../helper/logger';
import { PaymentStatus } from '../../models/enrolment/model';
import { applyPaymentChange } from '../../models/enrolment/repository';
import { getCheckoutSession } from './checkout';
import { PaymentReport, readPaymentReport } from './webhook';

/**
 * TECH DEBT (MSP-2320): the lambda behind the queue of Stripe events. The webhook route puts an event into the
 * queue after the signature check; here it changes the payment of its enrolment.
 * The queue can deliver an event more than once, and so can Stripe. The payment keeps the ids of the events that
 * changed it, so an event that comes again changes nothing.
 * The events of a batch are processed side by side, and each fails on its own: the answer names the failed ones,
 * and only those come back. After the retries of the queue an event goes to the dead-letter queue
 */
export async function processStripeEvents({ Records }: SQSEvent): Promise<SQSBatchResponse> {
  const results = await Promise.allSettled(Records.map(processRecord));
  const batchItemFailures: SQSBatchItemFailure[] = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') {
      return [];
    }
    const { messageId } = Records[index];
    error('A Stripe event failed, the queue will deliver it again: ', {
      messageId,
      reason: result.reason,
    });
    return [{ itemIdentifier: messageId }];
  });
  return { batchItemFailures };
}

/** The body of a message is the body of the webhook call: a Stripe event whose signature the route has checked */
async function processRecord({ body }: SQSRecord): Promise<void> {
  const event = JSON.parse(body) as Stripe.Event;
  const report = await readPaymentReport(event);
  if (report) {
    await applyReport(report);
  }
  log('A Stripe event is processed: ', {
    id: event.id,
    type: event.type,
    enrolmentId: report?.enrolmentId,
  });
}

/** Saves the report in the payment of its enrolment */
async function applyReport(report: PaymentReport): Promise<void> {
  const confirmed = await isConfirmed(report);
  if (!confirmed) {
    warn('Stripe does not confirm the completed checkout, the event is ignored: ', report);
    return;
  }
  const enrolment = await applyPaymentChange(report.enrolmentId, report.change);
  if (!enrolment) {
    warn('A Stripe event for an unknown enrolment, the event is ignored: ', report);
  }
}

/**
 * SD risk R03: a completed checkout is believed only when Stripe itself, asked through its API, says that the
 * session is settled (paid, or nothing to pay after a promotion code) and was created for this enrolment. An
 * expired checkout and a refused payment give no access to a test, so the signature is enough for them
 */
async function isConfirmed({ enrolmentId, change }: PaymentReport): Promise<boolean> {
  if (change.status !== PaymentStatus.COMPLETED) {
    return true;
  }
  const session = await getCheckoutSession(change.checkoutSessionId);
  return session.paid && session.enrolmentId === enrolmentId;
}
