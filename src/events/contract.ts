import { z } from 'zod';
import { IntegrationEvent } from '@idp-education/iet-cdk/contracts';
import { IdentityVerificationStatus, testUrlSchema } from '../models/enrolment/model';

/**
 * The `detail` of the events this service reads: `{ metadata, payload }`, as in contracts/asyncAPI.yaml.
 * The names of the events are in IntegrationEvent of iet-cdk. The events it sends have no schema here: the template of
 * their pipe makes them, see infra/parts/enrolment-events.ts
 */

/**
 * `detail` of EnrolmentAcknowledged. Not strict: the sender can add fields of its own, this service reads only
 * these
 */
export const enrolmentAcknowledgedEventSchema = z.object({
  metadata: z.object({
    eventId: z.string().min(1),
    eventType: z.literal(IntegrationEvent.ENROLMENT_ACKNOWLEDGED),
    source: z.string().min(1),
    resourceId: z.string().min(1),
    eventDateTime: z.number(),
  }),
  payload: z.object({
    externalSystemId: z.uuid().describe('The id of the enrolment in this service: `payload.id` of EnrolmentChanged'),
    id: z.string().min(1).optional().describe('The id of the enrolment in the SpeakNow system'),
    testUrl: testUrlSchema,
  }),
});

export type EnrolmentAcknowledgedEvent = z.infer<typeof enrolmentAcknowledgedEventSchema>;

/**
 * `detail` of IdentityVerificationChanged of iet-identity-verification-ms: one attempt to verify the identity.
 * Not strict: the event has more, this service reads only these
 */
export const identityVerificationChangedEventSchema = z.object({
  metadata: z.object({
    eventId: z.string().min(1),
    eventType: z.literal(IntegrationEvent.IDENTITY_VERIFICATION_CHANGED),
  }),
  payload: z.object({
    id: z.uuid().describe('The id of the attempt'),
    enrolmentId: z.uuid(),
    status: z.enum(IdentityVerificationStatus),
    reasonCode: z.string().describe('An empty string with VERIFIED: a pipe cannot leave a field out'),
    createdOn: z.iso.datetime().describe('When the attempt was made'),
  }),
});
