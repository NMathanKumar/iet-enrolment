import { randomUUID } from 'node:crypto';
import { CustomAttributeType, Entity } from 'electrodb';
import { getEnv } from '../../helper/environment';
import { NotFound } from '../../helper/http-error';
import { auditAttributes, createdBy } from '../audit';
import { client, now, requiredString } from '../dynamodb';
import { priceAttributes, productIdentityAttributes } from '../product/attributes';
import { testTakerAttributes } from '../user-profile/attributes';
import {
  IDENTITY_VERIFICATION_AUDIT_USER_ID,
  PAYMENT_PROVIDER_AUDIT_USER_ID,
  SPEAK_NOW_AUDIT_USER_ID,
} from '../../helper/auth';
import {
  Acknowledgement,
  acknowledgementChanges,
  Enrolment,
  EnrolmentStatus,
  IdentityVerification,
  identityVerificationChanges,
  IdentityVerificationStatus,
  PaymentChange,
  paymentChanges,
  PaymentProvider,
  PaymentStatus,
} from './model';

/** The enrolments table (per the TD): PK `id` (uuid), `userProfileId-index` GSI PK `userProfileId` */
export const enrolment = new Entity(
  {
    model: {
      entity: 'enrolment',
      version: '1',
      service: 'enrolment',
    },
    attributes: {
      id: {
        type: 'string',
        required: true,
        default: () => randomUUID(),
      },
      userProfileId: {
        type: 'string',
        required: true,
      },
      /** Copy of the profile at enrolment time */
      userProfile: {
        type: 'map',
        required: true,
        properties: {
          id: requiredString,
          ...testTakerAttributes,
        },
      },
      /** Copy of the product and its fee at enrolment time */
      product: {
        type: 'map',
        required: true,
        properties: {
          ...productIdentityAttributes,
          fee: {
            type: 'map',
            required: true,
            properties: priceAttributes,
          },
        },
      },
      /** The "about you" answers, set at check-in */
      checkInDetails: {
        type: 'map',
        properties: {
          countryOfResidence: requiredString,
          firstLanguage: requiredString,
          yearsOfEnglishEducation: {
            type: 'number',
            required: true,
          },
          resultCountry: requiredString,
        },
      },
      /** What the payment provider told us */
      payment: {
        type: 'map',
        properties: {
          provider: {
            type: CustomAttributeType<PaymentProvider>('string'),
            required: true,
          },
          status: {
            type: CustomAttributeType<PaymentStatus>('string'),
            required: true,
          },
          amount: {
            type: 'number',
            required: true,
          },
          currency: requiredString,
          checkoutSessionId: { type: 'string' },
          paymentIntentId: { type: 'string' },
          createdOn: { type: 'string' },
          eventId: { type: 'string' },
          /** Not in the API: see StoredPayment */
          eventIds: {
            type: 'list',
            items: { type: 'string' },
          },
          eventType: { type: 'string' },
          receivedOn: { type: 'string' },
        },
      },
      /** Set when the status becomes CONFIRMED */
      testWindow: {
        type: 'map',
        properties: {
          opensOn: requiredString,
          closesOn: requiredString,
        },
      },
      /** What SpeakNow answered when it received the enrolment */
      acknowledgement: {
        type: 'map',
        properties: {
          externalSystemId: { type: 'string' },
          testUrl: requiredString,
          createdOn: requiredString,
          modifiedOn: requiredString,
        },
      },
      /** The last attempt that the identity verification service reported */
      identityVerification: {
        type: 'map',
        properties: {
          id: requiredString,
          status: {
            type: CustomAttributeType<IdentityVerificationStatus>('string'),
            required: true,
          },
          reasonCode: { type: 'string' },
          createdOn: requiredString,
        },
      },
      status: {
        type: CustomAttributeType<EnrolmentStatus>('string'),
        required: true,
        default: EnrolmentStatus.IN_PROGRESS,
      },
      enrolmentDateTime: {
        type: 'string',
        required: true,
        readOnly: true,
        default: now,
      },
      ...auditAttributes,
    },
    indexes: {
      byId: {
        pk: {
          field: 'id',
          composite: ['id'],
          template: '${id}',
        },
      },
      byUserProfile: {
        index: 'userProfileId-index',
        pk: {
          field: 'userProfileId',
          composite: ['userProfileId'],
          template: '${userProfileId}',
        },
      },
    },
  },
  {
    client,
    table: getEnv('ENROLMENTS_TABLE'),
  }
);

/** create() adds attribute_not_exists on the id, so a new enrolment never overwrites another */
export async function createEnrolment(
  input: Pick<Enrolment, 'userProfileId' | 'userProfile' | 'product'>,
  auditUserId: string
): Promise<Enrolment> {
  const { data } = await enrolment
    .create({
      ...input,
      ...createdBy(auditUserId),
    })
    .go();
  return data;
}

/** 404 for an unknown id */
export async function requireEnrolment(id: string): Promise<Enrolment> {
  const { data } = await enrolment.get({ id }).go();
  if (!data) {
    throw NotFound('No such enrolment');
  }
  return data;
}

/** The enrolment, if it belongs to the profile. 404 (not 403) for another user's one, so its existence is not told */
export async function requireEnrolmentOfProfile(id: string, userProfileId: string): Promise<Enrolment> {
  const existing: Enrolment = await requireEnrolment(id);
  if (existing.userProfileId !== userProfileId) {
    throw NotFound('No such enrolment');
  }
  return existing;
}

/** Sets the given fields by id; the enrolment must exist */
export async function updateEnrolment(
  id: string,
  changes: Partial<Pick<Enrolment, 'checkInDetails' | 'status' | 'testWindow' | 'payment'>>,
  auditUserId: string
): Promise<Enrolment> {
  const { data } = await enrolment
    .patch({ id })
    .set({
      ...changes,
      modifiedBy: auditUserId,
    })
    .go({ response: 'all_new' });
  return data;
}

/**
 * Saves what the payment provider reported about the payment of an enrolment, and the test window that a completed
 * payment opens. Returns the enrolment as it is after that, or undefined for an unknown enrolment: the caller (the
 * lambda behind the queue of Stripe events, later the PaymentChangedEvent ingester) decides what that means. A
 * report that changes nothing (a repeated or a late event) saves nothing.
 * The write is conditional on the payment that the decision was made for: the same checkout session, with the
 * same last event. When two events race, or a new checkout starts in between, the second write fails and the
 * event is delivered again
 */
export async function applyPaymentChange(id: string, change: PaymentChange): Promise<Enrolment | undefined> {
  const { data: existing } = await enrolment.get({ id }).go();
  if (!existing) {
    return undefined;
  }
  const changes = paymentChanges(existing, change);
  if (!changes) {
    return existing;
  }
  const sessionBefore: string | undefined = existing.payment?.checkoutSessionId;
  const lastEventBefore: string | undefined = existing.payment?.eventId;
  const { data } = await enrolment
    .patch({ id })
    .set({
      ...changes,
      modifiedBy: PAYMENT_PROVIDER_AUDIT_USER_ID,
    })
    .where(({ payment }, { eq, notExists }) => {
      const isSameCheckout: string = eq(payment.checkoutSessionId, sessionBefore);
      const hasSameLastEvent: string = lastEventBefore
        ? eq(payment.eventId, lastEventBefore)
        : notExists(payment.eventId);
      return `${isSameCheckout} AND ${hasSameLastEvent}`;
    })
    .go({ response: 'all_new' });
  return data;
}

/**
 * Confirms an enrolment that SpeakNow has received and saves the link of its test. Returns the enrolment as it is
 * after that, or undefined for an unknown enrolment. An acknowledgement that changes nothing (not paid, or
 * confirmed before with the same link) saves nothing, so a repeated event writes no row and sends no new
 * EnrolmentChanged event.
 * The write is conditional on the status that the decision was made for: when two events race, the second write
 * fails and the event is delivered again
 */
export async function applyAcknowledgement(
  id: string,
  answer: Pick<Acknowledgement, 'externalSystemId' | 'testUrl'>
): Promise<Enrolment | undefined> {
  const { data: existing } = await enrolment.get({ id }).go();
  if (!existing) {
    return undefined;
  }
  const changes = acknowledgementChanges(existing, answer);
  if (!changes) {
    return existing;
  }
  const { data } = await enrolment
    .patch({ id })
    .set({
      ...changes,
      modifiedBy: SPEAK_NOW_AUDIT_USER_ID,
    })
    .where(({ status }, { eq }) => eq(status, existing.status))
    .go({ response: 'all_new' });
  return data;
}

/**
 * Saves the identity verification attempt that iet-identity-verification-ms reported. Returns the enrolment as it
 * is after that, or undefined for an unknown enrolment. An attempt that is not newer than the saved one saves
 * nothing, so a repeated event writes no row and sends no new EnrolmentChanged event
 */
export async function applyIdentityVerification(
  id: string,
  attempt: IdentityVerification
): Promise<Enrolment | undefined> {
  const { data: existing } = await enrolment.get({ id }).go();
  if (!existing) {
    return undefined;
  }
  const changes = identityVerificationChanges(existing, attempt);
  if (!changes) {
    return existing;
  }
  const { data } = await enrolment
    .patch({ id })
    .set({
      ...changes,
      modifiedBy: IDENTITY_VERIFICATION_AUDIT_USER_ID,
    })
    .go({ response: 'all_new' });
  return data;
}

/** The enrolments of a profile, newest first */
export async function listEnrolmentsOfProfile(userProfileId: string): Promise<Enrolment[]> {
  const { data } = await enrolment.query.byUserProfile({ userProfileId }).go({ pages: 'all' });
  return data.sort((a, b) => b.enrolmentDateTime.localeCompare(a.enrolmentDateTime));
}
