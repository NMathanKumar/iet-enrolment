import type { EventBridgeEvent } from 'aws-lambda';
import { IntegrationEvent } from '@idp-education/iet-cdk/contracts';
import { log, setCorrelationId, warn } from '../helper/logger';
import { EnrolmentStatus } from '../models/enrolment/model';
import { applyAcknowledgement } from '../models/enrolment/repository';
import { enrolmentAcknowledgedEventSchema } from './contract';

/**
 * The listener of EnrolmentAcknowledged on the integration bus: SpeakNow says it has received an enrolment.
 * A paid enrolment becomes CONFIRMED and gets the acknowledgement with the link of its test; this is the only thing
 * that confirms an enrolment outside the development status tool. Its test window is the one the payment opened.
 * A confirmed enrolment gets only the new link.
 * An acknowledgement of an enrolment that is not paid changes nothing and is not an error.
 * An event that does not match the contract and an unknown enrolment throw: Lambda tries twice more and then puts
 * the event into the dead-letter queue of this lambda, where it can be read and sent again
 */
export async function onEnrolmentAcknowledged(event: EventBridgeEvent<string, unknown>): Promise<void> {
  setCorrelationId(event.id);
  /** Throws for an event that does not match the contract: the error names the wrong fields */
  const { metadata, payload } = enrolmentAcknowledgedEventSchema.parse(event.detail);
  setCorrelationId(metadata.eventId);
  /** The names are those of the sender: its `externalSystemId` is our enrolment, its `id` is its own record */
  const enrolmentId: string = payload.externalSystemId;
  log(`${IntegrationEvent.ENROLMENT_ACKNOWLEDGED}: `, {
    id: event.id,
    source: event.source,
    enrolmentId,
  });

  const enrolment = await applyAcknowledgement(enrolmentId, {
    externalSystemId: payload.id,
    testUrl: payload.testUrl,
  });
  if (!enrolment) {
    throw new Error(`An acknowledgement of an unknown enrolment ${enrolmentId}`);
  }
  if (enrolment.status === EnrolmentStatus.IN_PROGRESS) {
    warn('An acknowledgement of an enrolment that is not paid, the event is ignored: ', {
      enrolmentId,
      paymentStatus: enrolment.payment?.status,
    });
    return;
  }
  log('The enrolment after the acknowledgement: ', {
    enrolmentId,
    status: enrolment.status,
    testWindow: enrolment.testWindow,
    acknowledgement: enrolment.acknowledgement,
  });
}
