import { requiredString } from '../dynamodb';

/**
 * ElectroDB attributes of the catalogue that are stored twice: in the catalogue itself and in the copy of the
 * product and its fee that an enrolment keeps. Declared once here, so the two can't drift apart
 */
export const productIdentityAttributes = {
  id: requiredString,
  name: requiredString,
} as const;

/** The price without its key (productId): what the API shows and what an enrolment copies */
export const priceAttributes = {
  country: requiredString,
  currency: requiredString,
  basePrice: {
    type: 'number',
    required: true,
  },
} as const;
