import type { EventBridgeEvent } from 'aws-lambda';
import { IntegrationEvent } from '@idp-education/iet-cdk/contracts';
import { log, setCorrelationId } from '../helper/logger';
import { applyIdentityVerification } from '../models/enrolment/repository';
import { identityVerificationChangedEventSchema } from './contract';

/**
 * The listener of IdentityVerificationChanged on the integration bus: iet-identity-verification-ms has checked the
 * identity of the test taker of an enrolment. The enrolment keeps the last attempt as `identityVerification`, so
 * the API and EnrolmentChanged say if the identity is verified.
 * The events can come twice or in another order: only an attempt newer than the saved one is saved.
 * An event that does not match the contract and an unknown enrolment throw: Lambda tries twice more and then puts
 * the event into the dead-letter queue of this lambda, where it can be read and sent again
 */
export async function onIdentityVerificationChanged(event: EventBridgeEvent<string, unknown>): Promise<void> {
  setCorrelationId(event.id);
  const { metadata, payload } = identityVerificationChangedEventSchema.parse(event.detail);
  setCorrelationId(metadata.eventId);
  const { enrolmentId, id, status, reasonCode, createdOn } = payload;
  log(`${IntegrationEvent.IDENTITY_VERIFICATION_CHANGED}: `, {
    id: event.id,
    source: event.source,
    enrolmentId,
    status,
    reasonCode,
  });

  const enrolment = await applyIdentityVerification(enrolmentId, {
    id,
    status,
    reasonCode: reasonCode || undefined,
    createdOn,
  });
  if (!enrolment) {
    throw new Error(`An identity verification of an unknown enrolment ${enrolmentId}`);
  }
}
