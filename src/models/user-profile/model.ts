import { z } from 'zod';
import { auditFields } from '../audit';

export const Gender = {
  MALE: 'MALE',
  FEMALE: 'FEMALE',
  OTHER: 'OTHER',
  PREFER_NOT_TO_SAY: 'PREFER_NOT_TO_SAY',
} as const;

export type Gender = (typeof Gender)[keyof typeof Gender];

export const UserProfileStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;

export type UserProfileStatus = (typeof UserProfileStatus)[keyof typeof UserProfileStatus];

/** What a person can accept. A new document is a new type here, not a new field of the profile */
export const AgreementType = {
  TERMS_AND_CONDITIONS: 'TERMS_AND_CONDITIONS',
} as const;

export type AgreementType = (typeof AgreementType)[keyof typeof AgreementType];

/** A test taker is a minor below this age: a parent/guardian must be given at sign-up (PRD 2.1) */
export const ADULT_AGE = 18;

/**
 * The schemas below are the one description of the model: the types are inferred from them, and the OpenAPI
 * generator prints them as the response schemas. restApiHandler also parses every response with them
 */
export const genderSchema = z.enum(Gender).meta({
  id: 'Gender',
  description: "The test taker's gender. Optional",
});

export const userProfileStatusSchema = z.enum(UserProfileStatus).meta({
  id: 'UserProfileStatus',
  description: 'Lifecycle state of a user profile',
});

export const agreementSchema = z
  .object({
    type: z.enum(AgreementType).describe('What was accepted'),
    version: z.string().describe('Version of the document that the client showed'),
    acceptedOn: z.iso.datetime().describe('When it was accepted. Set by the service'),
  })
  .meta({
    id: 'Agreement',
    description: 'One document that a test taker or a guardian accepted',
  });

/** Settings that the client keeps for the test taker. A new setting is a new field here */
export const preferencesSchema = z
  .object({
    hasSeenGuide: z.boolean().optional().describe('True after the test taker has seen the guide'),
  })
  .meta({
    id: 'Preferences',
    description: 'Settings of the test taker. Set by the client, the service only keeps them',
  });

export const guardianSchema = z
  .object({
    name: z.string().describe('Full name of the parent or guardian'),
    dateOfBirth: z.iso.date().describe('Date of birth of the guardian'),
    email: z.email().describe('Contact email address of the guardian'),
    relationship: z.string().describe('Relationship of the guardian to the test taker'),
    agreements: z.array(agreementSchema).default([]).describe('What the guardian accepted'),
  })
  .meta({
    id: 'Guardian',
    description: 'Parent/guardian of a test taker under 18, as stored with the profile',
  });

/**
 * A test taker's profile. Keyed by `id` (uuid); the Cognito `sub` is resolved to it through the `sub-index` GSI.
 * Enrolments reference the profile by `id` (userProfileId), so `id` — not `sub` — is the stable key.
 */
export const userProfileSchema = z
  .object({
    id: z.uuid().describe('Unique identifier of the profile'),
    /** Not z.uuid(): a Cognito sub looks like a UUID, but it does not always pass the UUID check */
    sub: z.string().describe('Cognito sub (subject) of the signed-in user'),
    givenName: z.string().describe("The test taker's given (first) name"),
    familyName: z.string().describe("The test taker's family (last) name"),
    email: z.string().describe("The test taker's email address. Mirrors the user pool, refreshed on read"),
    dateOfBirth: z.iso.date().describe("The test taker's date of birth"),
    gender: genderSchema.optional(),
    guardianDetails: guardianSchema.optional(),
    /** A profile made before agreements existed has none in the table: the response gives it an empty list */
    agreements: z.array(agreementSchema).default([]).describe('What the test taker accepted'),
    /** A profile made before preferences existed has none in the table: the response gives it an empty object */
    preferences: preferencesSchema.default({}),
    status: userProfileStatusSchema,
    deletionRequestedOn: z.iso
      .datetime()
      .optional()
      .describe('Set when the test taker requested account deletion. The account is not deleted by this'),
    ...auditFields,
  })
  .meta({
    id: 'UserProfile',
    description: "A test taker's profile",
  });

export type Agreement = z.infer<typeof agreementSchema>;
export type Preferences = z.infer<typeof preferencesSchema>;
export type Guardian = z.infer<typeof guardianSchema>;
export type UserProfile = z.infer<typeof userProfileSchema>;

/**
 * Full years between the date of birth and `today`, both taken as calendar dates (YYYY-MM-DD, UTC for today).
 * The date of birth must be a date on the calendar: the contract checks it
 */
export function ageOn(dateOfBirth: string, today: Date = new Date()): number {
  const [year, month, day] = dateOfBirth.split('-').map(Number);
  const hadBirthdayThisYear: boolean =
    today.getUTCMonth() > month - 1 || (today.getUTCMonth() === month - 1 && today.getUTCDate() >= day);
  return today.getUTCFullYear() - year - (hadBirthdayThisYear ? 0 : 1);
}
