import { CustomAttributeType } from 'electrodb';
import { requiredString } from '../dynamodb';
import type { AgreementType, Gender } from './model';

/**
 * ElectroDB attributes of a test taker that are stored twice: in the profile itself and in the copy of it that an
 * enrolment keeps (userProfile). Declared once here, so the two can't drift apart.
 * No Entity in this file on purpose: importing it must not need the table name of the other model
 */

/** What a person accepted: one item per document, with its version and the time */
export const agreementsAttribute = {
  type: 'list',
  required: true,
  items: {
    type: 'map',
    properties: {
      type: {
        type: CustomAttributeType<AgreementType>('string'),
        required: true,
      },
      version: requiredString,
      acceptedOn: requiredString,
    },
  },
} as const;

/** Parent/guardian of a test taker under 18, with what they accepted */
export const guardianAttribute = {
  type: 'map',
  properties: {
    name: requiredString,
    dateOfBirth: requiredString,
    email: requiredString,
    relationship: requiredString,
    agreements: agreementsAttribute,
  },
} as const;

/** `id` is not here: the profile generates it, the copy takes it from the profile */
export const testTakerAttributes = {
  sub: requiredString,
  givenName: requiredString,
  familyName: requiredString,
  email: requiredString,
  dateOfBirth: requiredString,
  gender: { type: CustomAttributeType<Gender>('string') },
  guardianDetails: guardianAttribute,
} as const;
