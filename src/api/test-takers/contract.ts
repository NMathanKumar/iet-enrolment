import { z } from 'zod';
import { ADULT_AGE, ageOn, Gender } from '../../models/user-profile/model';

/** ISO date YYYY-MM-DD that is on the calendar: 2001-02-30 is rejected */
const isoDate = z.iso.date();

const gender = z.enum(Gender);

/** The test taker has seen the guide. The client decides when, the service only keeps the flag */
const hasSeenGuide = z.boolean();

/**
 * Consent to the Terms and Conditions (PRD 2.1): the box must be ticked, and the client says which version of the
 * terms it showed. The service adds the time
 */
const consent = {
  termsAccepted: z.literal(true),
  termsVersion: z.string().min(1).max(64),
};

/** Parent/guardian of a test taker under 18, who accepts the same terms. The consent time is set by the service */
const guardian = z.strictObject({
  name: z.string().min(1).max(256),
  dateOfBirth: isoDate,
  email: z.email().max(256),
  relationship: z.string().min(1).max(64),
  ...consent,
});

/**
 * Body of POST /test-takers/v1/me. sub and email come from the token/pool, so they are not in the body.
 * Every test taker accepts the terms. `guardian` is required for a test taker under 18 on the date of the request and must be omitted otherwise
 */
export const createUserProfileBody = z
  .strictObject({
    givenName: z.string().min(1).max(256),
    familyName: z.string().min(1).max(256),
    dateOfBirth: isoDate,
    gender: gender.optional(),
    hasSeenGuide: hasSeenGuide.optional(),
    ...consent,
    guardian: guardian.optional(),
  })
  .superRefine((body, context) => {
    /** This rule runs even when a field has a format error, and there is no age without a date of birth */
    if (!isoDate.safeParse(body.dateOfBirth).success) {
      return;
    }
    const isMinor: boolean = ageOn(body.dateOfBirth) < ADULT_AGE;
    if (isMinor && !body.guardian) {
      context.addIssue({
        code: 'custom',
        path: ['guardian'],
        message: `Required for a test taker under ${ADULT_AGE}`,
      });
    }
    if (!isMinor && body.guardian) {
      context.addIssue({
        code: 'custom',
        path: ['guardian'],
        message: `Not allowed for a test taker aged ${ADULT_AGE} or over`,
      });
    }
  });

/**
 * Body of PUT /test-takers/v1/me: only the editable fields. givenName, familyName, dateOfBirth and email are
 * mandatory sign-up fields and are rejected here
 */
export const updateUserProfileBody = z.strictObject({
  gender: gender.optional(),
  hasSeenGuide: hasSeenGuide.optional(),
});
