import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../src/helper/http-error';
import { buildEnrolment } from '../src/models/enrolment/snapshot';
import { Fee, Product, ProductStatus } from '../src/models/product/model';
import { Agreement, AgreementType, Gender, UserProfile, UserProfileStatus } from '../src/models/user-profile/model';

/** Asserts the HttpError status, which is what the client sees */
const throwsStatus = (fn: () => unknown, statusCode: number) =>
  assert.throws(fn, (error: unknown) => error instanceof HttpError && error.statusCode === statusCode);

describe('buildEnrolment', () => {
  const terms: Agreement = {
    type: AgreementType.TERMS_AND_CONDITIONS,
    version: '2026-11',
    acceptedOn: '2026-11-01T00:00:00.000Z',
  };
  const profile: UserProfile = {
    id: 'profile-1',
    sub: 'sub-1',
    givenName: 'Ada',
    familyName: 'Lovelace',
    email: 'ada@example.com',
    dateOfBirth: '1990-01-01',
    gender: Gender.FEMALE,
    agreements: [terms],
    preferences: {},
    status: UserProfileStatus.ACTIVE,
    createdOn: '2026-11-01T00:00:00.000Z',
    modifiedOn: '2026-11-01T00:00:00.000Z',
    createdBy: 'pool-1:sub-1',
    modifiedBy: 'pool-1:sub-1',
  };
  const product: Product = {
    id: 'prod-001',
    name: 'HST',
    status: ProductStatus.ACTIVE,
  };
  const fees: Fee[] = [
    {
      productId: 'prod-001',
      country: 'AUS',
      currency: 'AUD',
      basePrice: 89,
    },
    {
      productId: 'prod-001',
      country: 'USA',
      currency: 'USD',
      basePrice: 69,
    },
  ];

  it('copies the profile, the product and the fee of the given country', () => {
    assert.deepEqual(buildEnrolment(profile, product, fees, 'USA'), {
      userProfileId: 'profile-1',
      userProfile: {
        id: 'profile-1',
        sub: 'sub-1',
        givenName: 'Ada',
        familyName: 'Lovelace',
        email: 'ada@example.com',
        dateOfBirth: '1990-01-01',
        gender: Gender.FEMALE,
        guardianDetails: undefined,
      },
      product: {
        id: 'prod-001',
        name: 'HST',
        fee: {
          country: 'USA',
          currency: 'USD',
          basePrice: 69,
        },
      },
    });
  });

  it('keeps the copy when the profile changes later', () => {
    const enrolment = buildEnrolment(profile, product, fees, 'AUS');
    profile.givenName = 'Changed';
    assert.equal(enrolment.userProfile.givenName, 'Ada');
    profile.givenName = 'Ada';
  });

  it('copies the guardian of a test taker who registered under 18', () => {
    const guardianDetails = {
      name: 'Anne Lovelace',
      dateOfBirth: '1980-05-17',
      email: 'anne@example.com',
      relationship: 'Mother',
      agreements: [terms],
    };
    const minor: UserProfile = {
      ...profile,
      guardianDetails,
    };
    const enrolment = buildEnrolment(minor, product, fees, 'AUS');
    assert.deepEqual(enrolment.userProfile.guardianDetails, guardianDetails);
    assert.notEqual(enrolment.userProfile.guardianDetails, guardianDetails);
  });

  it('answers 404 for an unknown or inactive product', () => {
    const inactive: Product = {
      ...product,
      status: ProductStatus.INACTIVE,
    };
    throwsStatus(() => buildEnrolment(profile, undefined, fees, 'AUS'), 404);
    throwsStatus(() => buildEnrolment(profile, inactive, fees, 'AUS'), 404);
  });

  it('answers 400 when the product has no price in the country', () => {
    throwsStatus(() => buildEnrolment(profile, product, fees, 'IND'), 400);
  });
});
