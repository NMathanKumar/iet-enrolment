import { z } from 'zod';
import { getEnv } from '../../helper/environment';
import { Conflict, ErrorCode } from '../../helper/http-error';
import { auditFields } from '../audit';
import { feeSchema, productSchema } from '../product/model';
import { userProfileSchema } from '../user-profile/model';

/**
 * SD lifecycle: IN_PROGRESS → CONFIRMED → COMPLETED. A new enrolment is IN_PROGRESS, and a payment does not change
 * that: the enrolment is CONFIRMED only when SpeakNow says it has received a paid and verified enrolment
 * (the EnrolmentAcknowledged event, see acknowledgementChanges). The development status tool can set it by hand
 */
export const EnrolmentStatus = {
  IN_PROGRESS: 'IN_PROGRESS',
  CONFIRMED: 'CONFIRMED',
  COMPLETED: 'COMPLETED',
} as const;

export type EnrolmentStatus = (typeof EnrolmentStatus)[keyof typeof EnrolmentStatus];

/** The schemas are the one description of the model: the types and the OpenAPI response schemas come from them */
export const enrolmentStatusSchema = z.enum(EnrolmentStatus).meta({
  id: 'EnrolmentStatus',
  description: 'IN_PROGRESS → CONFIRMED (paid, verified and received by SpeakNow) → COMPLETED',
});

/** SD: the test taker has this many days to take the test, counted from the purchase: the moment the payment is completed */
export const TEST_WINDOW_DAYS = 21;

export const testWindowSchema = z
  .object({
    opensOn: z.iso.datetime().describe('When the payment was completed: the window opens'),
    closesOn: z.iso.datetime().describe(`${TEST_WINDOW_DAYS} days later: the last moment to take the test`),
  })
  .meta({
    id: 'TestWindow',
    description: 'The time in which the test taker can take the test. It starts when the payment is completed',
  });

/** Only https: the portal opens this link for the test taker, so a link of another kind is never saved */
export const testUrlSchema = z.url({ protocol: /^https$/ }).describe('Where the test taker takes the test. https only');

export const acknowledgementSchema = z
  .object({
    externalSystemId: z.string().optional().describe('The id of the enrolment in the SpeakNow system'),
    testUrl: testUrlSchema,
    createdOn: z.iso.datetime().describe('When the acknowledgement was received'),
    modifiedOn: z.iso.datetime().describe('When the acknowledgement was last changed'),
  })
  .meta({
    id: 'Acknowledgement',
    description: 'What SpeakNow answered when it received the enrolment',
  });

/** `status` of an attempt in iet-identity-verification-ms, which decides it */
export const IdentityVerificationStatus = {
  VERIFIED: 'VERIFIED',
  FAILED: 'FAILED',
  PENDING_REVIEW: 'PENDING_REVIEW',
} as const;

export type IdentityVerificationStatus = (typeof IdentityVerificationStatus)[keyof typeof IdentityVerificationStatus];

export const identityVerificationSchema = z
  .object({
    id: z.uuid().describe('The id of the attempt in the identity verification service'),
    status: z
      .enum(IdentityVerificationStatus)
      .describe('FAILED: a new attempt is possible. PENDING_REVIEW: a person decides, and no attempt follows'),
    reasonCode: z.string().optional().describe('Why the attempt did not pass. With FAILED and PENDING_REVIEW'),
    createdOn: z.iso.datetime().describe('When the attempt was made'),
  })
  .meta({
    id: 'IdentityVerification',
    description: 'The last identity verification attempt of the enrolment, as iet-identity-verification-ms reported it',
  });

/** SD payment lifecycle */
export const PaymentStatus = {
  PENDING: 'PENDING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
} as const;

export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentProvider = {
  STRIPE: 'STRIPE',
} as const;

export type PaymentProvider = (typeof PaymentProvider)[keyof typeof PaymentProvider];

/**
 * FAILED is not an end: the provider refused a try to pay (a declined card), and the checkout stays open for
 * another try. COMPLETED or EXPIRED follows it
 */
export const paymentStatusSchema = z.enum(PaymentStatus).meta({
  id: 'PaymentStatus',
  description:
    'PENDING (checkout started) → COMPLETED or EXPIRED. FAILED: the last try to pay was refused, ' +
    'and the same checkout can still be paid',
});

/**
 * The payment of an enrolment: a record of what the payment provider told us, never card data.
 * POST …/payments starts it as PENDING, the events of the provider change the status.
 * It keeps what the prototype (envoy-enrolment-ms) keeps in its `payment` column, with the names of this service
 */
export const paymentSchema = z
  .object({
    provider: z.enum(PaymentProvider).describe('The payment provider'),
    status: paymentStatusSchema,
    amount: z.number().describe('The amount to pay, in the same units as the fee of the enrolment'),
    currency: z.string().describe('ISO 4217, e.g. AUD, USD, INR'),
    checkoutSessionId: z.string().optional().describe('Id of the checkout session at the provider'),
    paymentIntentId: z.string().optional().describe('Id of the payment intent at the provider'),
    createdOn: z.iso.datetime().optional().describe('When the checkout was started'),
    eventId: z.string().optional().describe('Id of the provider event that set the status'),
    eventType: z.string().optional().describe('Type of that event, e.g. checkout.session.completed'),
    receivedOn: z.iso.datetime().optional().describe('When that event was received'),
  })
  .meta({
    id: 'Payment',
    description: 'The payment of an enrolment',
  });

/** Upper limit of checkInDetails.yearsOfEnglishEducation: guards against a typo, not a business rule */
export const MAX_YEARS_OF_ENGLISH_EDUCATION = 100;

/** ISO 3166-1 alpha-3: AUS, USA, IND */
export const countryCodeSchema = z.string().regex(/^[A-Z]{3}$/);

/** PRD 2.1, Onboarding: what the test taker tells about themselves at check-in, before the identity verification */
export const checkInDetailsSchema = z
  .strictObject({
    countryOfResidence: countryCodeSchema.describe('Country of residence, ISO 3166-1 alpha-3'),
    firstLanguage: z
      .string()
      .regex(/^[a-z]{2,3}$/)
      .describe("The test taker's first language, ISO 639 code (en, eng)"),
    yearsOfEnglishEducation: z
      .number()
      .int()
      .min(0)
      .max(MAX_YEARS_OF_ENGLISH_EDUCATION)
      .describe('Years the test taker was educated in English'),
    resultCountry: countryCodeSchema.describe(
      'Country where the test taker plans to use the result, ISO 3166-1 alpha-3'
    ),
  })
  .meta({
    id: 'CheckInDetails',
    description: 'Check-in ("about you") answers of an enrolment',
  });

export const userProfileSnapshotSchema = userProfileSchema
  .pick({
    id: true,
    sub: true,
    givenName: true,
    familyName: true,
    email: true,
    dateOfBirth: true,
    gender: true,
    guardianDetails: true,
  })
  .meta({
    id: 'UserProfileSnapshot',
    description: 'The profile as it was when the enrolment was made. Later profile changes do not touch it',
  });

export const productSnapshotSchema = productSchema
  .pick({
    id: true,
    name: true,
  })
  .extend({ fee: feeSchema })
  .meta({
    id: 'ProductSnapshot',
    description: 'The product and its price as they were when the enrolment was made',
  });

export const enrolmentSchema = z
  .object({
    id: z.uuid().describe('Unique identifier of the enrolment'),
    userProfileId: z.uuid().describe("Identifier of the test taker's profile"),
    userProfile: userProfileSnapshotSchema,
    product: productSnapshotSchema,
    status: enrolmentStatusSchema,
    enrolmentDateTime: z.iso.datetime().describe('When the enrolment was made'),
    checkInDetails: checkInDetailsSchema.optional(),
    payment: paymentSchema.optional(),
    testWindow: testWindowSchema.optional(),
    acknowledgement: acknowledgementSchema.optional(),
    identityVerification: identityVerificationSchema.optional(),
    ...auditFields,
  })
  .meta({
    id: 'Enrolment',
    description: "A test taker's enrolment in a product",
  });

export type UserProfileSnapshot = z.infer<typeof userProfileSnapshotSchema>;
export type CheckInDetails = z.infer<typeof checkInDetailsSchema>;
export type ProductSnapshot = z.infer<typeof productSnapshotSchema>;
export type Payment = z.infer<typeof paymentSchema>;
/**
 * The payment as the table keeps it. `eventIds` are the ids of all the provider events that changed it, the
 * oldest first: a repeated event is skipped by them. They are for this service only, so they are not in
 * paymentSchema, and the API does not return them
 */
export type StoredPayment = Payment & { eventIds?: string[] };
export type TestWindow = z.infer<typeof testWindowSchema>;
export type Acknowledgement = z.infer<typeof acknowledgementSchema>;
export type IdentityVerification = z.infer<typeof identityVerificationSchema>;
export type Enrolment = z.infer<typeof enrolmentSchema>;

/** What the payment provider told us about a checkout, in our own words: no type of the provider leaves its module */
export interface PaymentChange {
  status: Exclude<PaymentStatus, typeof PaymentStatus.PENDING>;
  /** The checkout session the report is about */
  checkoutSessionId: string;
  paymentIntentId?: string;
  /** The event of the provider that carries the report */
  eventId: string;
  eventType: string;
}

/** The window of a test bought at `purchasedOn`: it opens then and closes TEST_WINDOW_DAYS later, to the millisecond */
export function testWindowFrom(purchasedOn: Date): TestWindow {
  const closesOn = new Date(purchasedOn);
  closesOn.setUTCDate(closesOn.getUTCDate() + TEST_WINDOW_DAYS);
  return {
    opensOn: purchasedOn.toISOString(),
    closesOn: closesOn.toISOString(),
  };
}

/**
 * What to save when an enrolment gets a status. The completed payment opens the test window (see paymentChanges),
 * so CONFIRMED opens it only for an enrolment that has none: one that was confirmed by hand, or paid before the
 * payment opened the window.
 * The window is set once: a later change of the status does not move or remove it
 */
export function statusChanges(
  existing: Pick<Enrolment, 'testWindow'>,
  status: EnrolmentStatus,
  now: Date = new Date()
): Pick<Enrolment, 'status' | 'testWindow'> {
  const opensTestWindow: boolean = status === EnrolmentStatus.CONFIRMED && !existing.testWindow;
  if (!opensTestWindow) {
    return { status };
  }
  return {
    status,
    testWindow: testWindowFrom(now),
  };
}

/**
 * What to save when SpeakNow says it has received the enrolment, or undefined when that changes nothing:
 * - the enrolment is not paid: only a paid enrolment can be confirmed, whatever the sender says;
 * - the enrolment is COMPLETED: the test is taken, its link is not needed any more;
 * - the enrolment is CONFIRMED and has this link already: a repeated acknowledgement.
 * A paid IN_PROGRESS enrolment becomes CONFIRMED and keeps the test window that the payment opened. A CONFIRMED
 * enrolment gets only the new acknowledgement: SpeakNow can give another link, and the status and the test window
 * stay as they are
 */
export function acknowledgementChanges(
  existing: Pick<Enrolment, 'status' | 'payment' | 'testWindow' | 'acknowledgement'>,
  answer: Pick<Acknowledgement, 'externalSystemId' | 'testUrl'>,
  now: Date = new Date()
): Partial<Pick<Enrolment, 'status' | 'testWindow' | 'acknowledgement'>> | undefined {
  if (!isPaid(existing)) {
    return undefined;
  }
  const acknowledgement: Acknowledgement = {
    ...answer,
    createdOn: existing.acknowledgement?.createdOn ?? now.toISOString(),
    modifiedOn: now.toISOString(),
  };
  switch (existing.status) {
    case EnrolmentStatus.IN_PROGRESS:
      return {
        ...statusChanges(existing, EnrolmentStatus.CONFIRMED, now),
        acknowledgement,
      };
    case EnrolmentStatus.CONFIRMED:
      /** The same link again: saving it would send one more EnrolmentChanged event for nothing */
      if (existing.acknowledgement?.testUrl === answer.testUrl) {
        return undefined;
      }
      return { acknowledgement };
    default:
      return undefined;
  }
}

/**
 * What to save when the identity verification service reports an attempt, or undefined when the enrolment has
 * this attempt or a newer one: the bus can deliver an event twice or late
 */
export function identityVerificationChanges(
  existing: Pick<Enrolment, 'identityVerification'>,
  attempt: IdentityVerification
): Pick<Enrolment, 'identityVerification'> | undefined {
  const saved: IdentityVerification | undefined = existing.identityVerification;
  const isNewer: boolean = !saved || attempt.createdOn > saved.createdOn;
  return isNewer ? { identityVerification: attempt } : undefined;
}

/**
 * Product rule (MSP-2772): a test taker can buy at most PURCHASE_LIMIT_COUNT tests in any
 * PURCHASE_LIMIT_WINDOW_DAYS days, whatever the product. Both are environment variables, set from `purchaseLimit`
 * of the stage config. The window is rolling, not a calendar month: it is the days right before the check, counted
 * as 24 hours each
 */
const DAY_MS: number = 24 * 60 * 60 * 1000;

/**
 * 409 with the code PURCHASE_LIMIT_REACHED when the test taker has already bought PURCHASE_LIMIT_COUNT tests in the
 * window. `nextEligibleAt` in the error is the moment the next purchase becomes possible: when the oldest purchase
 * that stands in the way leaves the window. The title and the message are the copy approved by the product. The message has no date but the
 * placeholder {nextEligibleAt}: the client puts the date there as DD/MM/YYYY in the time zone of the test taker,
 * which this service does not know.
 * Every paid enrolment in the window counts, also one whose test was taken or was never used.
 * The check only reads: nothing in the table keeps a purchase over the limit out, so two payments of two
 * enrolments at the same moment can both pass
 */
export function assertPurchaseLimitNotReached(enrolments: Pick<Enrolment, 'payment'>[], now: Date = new Date()): void {
  const count: number = Number(getEnv('PURCHASE_LIMIT_COUNT'));
  const windowDays: number = Number(getEnv('PURCHASE_LIMIT_WINDOW_DAYS'));
  const windowMs: number = windowDays * DAY_MS;
  const windowStart: number = now.getTime() - windowMs;
  const purchasesNewestFirst: number[] = enrolments
    .map(purchaseTime)
    .filter((time) => time !== undefined)
    .filter((time) => time > windowStart)
    .sort((a, b) => b - a);
  /** With the limit of 5, the fifth newest purchase: the next one is possible when this one leaves the window */
  const blockingPurchase: number | undefined = purchasesNewestFirst[count - 1];
  if (blockingPurchase === undefined) {
    return;
  }
  const nextEligibleAt: string = new Date(blockingPurchase + windowMs).toISOString();
  const message: string = `You've reached the limit of ${count} test purchases within ${windowDays} days. You can purchase another test from {nextEligibleAt}.`;
  throw Conflict(message, {
    title: 'Test purchase limit reached',
    code: ErrorCode.PURCHASE_LIMIT_REACHED,
    nextEligibleAt,
  });
}

/** When the test of the enrolment was bought: the moment the provider reported the completed payment */
function purchaseTime(enrolment: Pick<Enrolment, 'payment'>): number | undefined {
  const receivedOn: string | undefined = enrolment.payment?.receivedOn;
  return isPaid(enrolment) && receivedOn ? Date.parse(receivedOn) : undefined;
}

/** 409 for an enrolment that is already paid: a second payment can't start for it */
export function assertNotPaid(enrolment: Pick<Enrolment, 'payment'>): void {
  if (isPaid(enrolment)) {
    throw Conflict('The enrolment is already paid');
  }
}

/**
 * The one place that says what "paid" is: the provider has reported the payment as completed.
 * The status of the enrolment says nothing about it: a paid enrolment is still IN_PROGRESS
 */
function isPaid({ payment }: Pick<Enrolment, 'payment'>): boolean {
  return payment?.status === PaymentStatus.COMPLETED;
}

/**
 * What to save when the provider reports the result of a checkout, or undefined when the report changes nothing:
 * - the event of the report changed this payment before: the provider and the queue can deliver an event twice;
 * - the enrolment has no payment, or the payment is completed: nothing follows COMPLETED, so a late event is
 *   ignored;
 * - the report is about another checkout session than the one of the payment (an older, replaced one);
 * - a refused try is reported after the checkout expired: the reports can come in any order, and an expired
 *   checkout takes no more tries.
 * The payment changes, and a completed payment opens the test window: the purchase starts the TEST_WINDOW_DAYS
 * (MSP-2774). A window that is already there stays. The status of the enrolment stays as it is: a paid enrolment
 * is still IN_PROGRESS.
 * The id of the event is saved with the change, in the same record: there is no moment when one is saved and the
 * other is not
 */
export function paymentChanges(
  existing: Pick<Enrolment, 'testWindow'> & { payment?: StoredPayment },
  change: PaymentChange,
  now: Date = new Date()
): (Pick<Enrolment, 'testWindow'> & { payment: StoredPayment }) | undefined {
  const { payment } = existing;
  if (!payment || !changesPayment(payment, change)) {
    return undefined;
  }
  const changed: StoredPayment = {
    ...payment,
    status: change.status,
    paymentIntentId: change.paymentIntentId,
    eventId: change.eventId,
    eventIds: [...appliedEventIds(payment), change.eventId],
    eventType: change.eventType,
    receivedOn: now.toISOString(),
  };
  const opensTestWindow: boolean = change.status === PaymentStatus.COMPLETED && !existing.testWindow;
  if (!opensTestWindow) {
    return { payment: changed };
  }
  return {
    payment: changed,
    testWindow: testWindowFrom(now),
  };
}

/** A payment saved before `eventIds` existed has only the id of its last event */
function appliedEventIds({ eventIds, eventId }: StoredPayment): string[] {
  return eventIds ?? (eventId ? [eventId] : []);
}

function changesPayment(payment: StoredPayment, change: PaymentChange): boolean {
  const isRepeated: boolean = appliedEventIds(payment).includes(change.eventId);
  const isOfThisCheckout: boolean = payment.checkoutSessionId === change.checkoutSessionId;
  if (isRepeated || isPaid({ payment }) || !isOfThisCheckout) {
    return false;
  }
  const isLateFailure: boolean = change.status === PaymentStatus.FAILED && payment.status === PaymentStatus.EXPIRED;
  return !isLateFailure;
}
