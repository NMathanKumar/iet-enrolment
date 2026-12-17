import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { z } from 'zod';
import { createUserProfileBody, updateUserProfileBody } from '../src/api/test-takers/contract';
import { getAuditUserId } from '../src/helper/auth';
import { ageOn } from '../src/models/user-profile/model';

/** A date of birth that makes the test taker `years` old today, shifted by `days` (+1 = the birthday is tomorrow) */
function bornYearsAgo(years: number, days = 0): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The 400 message parts: one `path: message` per issue */
const errorOf = (schema: z.ZodType, body: unknown): string | undefined =>
  schema
    .safeParse(body)
    .error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
    .join('; ');

describe('ageOn', () => {
  const today = new Date('2026-11-13T10:00:00Z');

  it('counts full years: the birthday itself counts, the day before does not', () => {
    assert.equal(ageOn('2008-11-13', today), 18);
    assert.equal(ageOn('2008-11-14', today), 17);
    assert.equal(ageOn('2008-12-01', today), 17);
    assert.equal(ageOn('1990-01-01', today), 36);
  });
});

describe('POST /test-takers/v1/me body', () => {
  const adult = {
    givenName: 'Ada',
    familyName: 'Lovelace',
    dateOfBirth: bornYearsAgo(18),
    termsAccepted: true,
    termsVersion: '2026-11',
  };
  const guardian = {
    name: 'Anne Lovelace',
    dateOfBirth: '1980-05-17',
    email: 'anne@example.com',
    relationship: 'Mother',
    termsAccepted: true,
    termsVersion: '2026-11',
  };
  const minor = {
    ...adult,
    dateOfBirth: bornYearsAgo(18, 1),
    guardian,
  };

  /** The body with one field replaced */
  const adultWith = (field: string, value: unknown) => ({
    ...adult,
    [field]: value,
  });
  const minorWith = (field: string, value: unknown) => ({
    ...minor,
    [field]: value,
  });
  const minorWithGuardian = (field: string, value: unknown) =>
    minorWith('guardian', {
      ...guardian,
      [field]: value,
    });

  it('accepts an adult without gender and without a guardian', () => {
    assert.equal(errorOf(createUserProfileBody, adult), undefined);
    assert.equal(errorOf(createUserProfileBody, adultWith('gender', 'FEMALE')), undefined);
  });

  it('takes hasSeenGuide as an optional true or false', () => {
    assert.equal(errorOf(createUserProfileBody, adultWith('hasSeenGuide', true)), undefined);
    assert.equal(errorOf(createUserProfileBody, adultWith('hasSeenGuide', false)), undefined);
    assert.match(errorOf(createUserProfileBody, adultWith('hasSeenGuide', 'true')) ?? '', /^hasSeenGuide: /);
  });

  it('rejects a test taker who has not accepted the terms or does not say which version', () => {
    assert.match(errorOf(createUserProfileBody, adultWith('termsAccepted', false)) ?? '', /^termsAccepted: /);
    assert.match(errorOf(createUserProfileBody, adultWith('termsAccepted', undefined)) ?? '', /^termsAccepted: /);
    assert.match(errorOf(createUserProfileBody, adultWith('termsVersion', undefined)) ?? '', /^termsVersion: /);
  });

  it('rejects a guardian for a test taker who turns 18 today', () => {
    assert.match(
      errorOf(createUserProfileBody, adultWith('guardian', guardian)) ?? '',
      /^guardian: Not allowed for a test taker aged 18 or over$/
    );
  });

  it('accepts a test taker who turns 18 tomorrow only with a guardian', () => {
    assert.equal(errorOf(createUserProfileBody, minor), undefined);
    assert.match(
      errorOf(createUserProfileBody, minorWith('guardian', undefined)) ?? '',
      /^guardian: Required for a test taker under 18$/
    );
  });

  it('rejects a guardian with a missing field or without the accepted terms', () => {
    for (const field of Object.keys(guardian)) {
      assert.match(
        errorOf(createUserProfileBody, minorWithGuardian(field, undefined)) ?? '',
        new RegExp(`guardian.${field}: `)
      );
    }
    assert.match(
      errorOf(createUserProfileBody, minorWithGuardian('termsAccepted', false)) ?? '',
      /^guardian.termsAccepted: /
    );
    assert.match(
      errorOf(createUserProfileBody, minorWithGuardian('email', 'not-an-email')) ?? '',
      /^guardian.email: Invalid email address$/
    );
  });

  it('rejects dates that are not on the calendar, an unknown gender and unknown fields', () => {
    assert.match(
      errorOf(createUserProfileBody, adultWith('dateOfBirth', '2001-02-30')) ?? '',
      /^dateOfBirth: Invalid ISO date$/
    );
    assert.match(
      errorOf(createUserProfileBody, minorWithGuardian('dateOfBirth', '1980-02-30')) ?? '',
      /^guardian.dateOfBirth: Invalid ISO date$/
    );
    assert.match(errorOf(createUserProfileBody, adultWith('gender', 'UNKNOWN')) ?? '', /^gender: /);
    assert.match(
      errorOf(createUserProfileBody, adultWith('email', 'ada@example.com')) ?? '',
      /^: Unrecognized key: "email"$/
    );
  });
});

describe('PUT /test-takers/v1/me body', () => {
  it('accepts the editable fields only', () => {
    assert.equal(errorOf(updateUserProfileBody, { gender: 'OTHER' }), undefined);
    assert.equal(errorOf(updateUserProfileBody, { hasSeenGuide: true }), undefined);
    assert.equal(errorOf(updateUserProfileBody, { hasSeenGuide: false }), undefined);
    assert.equal(errorOf(updateUserProfileBody, {}), undefined);
    assert.match(errorOf(updateUserProfileBody, { hasSeenGuide: 1 }) ?? '', /^hasSeenGuide: /);
  });

  it('rejects the mandatory sign-up fields', () => {
    for (const field of ['givenName', 'familyName', 'dateOfBirth', 'email']) {
      assert.match(errorOf(updateUserProfileBody, { [field]: 'x' }) ?? '', new RegExp(`Unrecognized key: "${field}"`));
    }
  });
});

describe('getAuditUserId', () => {
  it('joins the user pool id from the issuer with the sub', () => {
    assert.equal(
      getAuditUserId({
        sub: 'd68d5a42',
        iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/ap-southeast-1_AbCdEf123',
      }),
      'ap-southeast-1_AbCdEf123:d68d5a42'
    );
  });

  it('throws without an issuer', () => {
    assert.throws(() => getAuditUserId({ sub: 'd68d5a42' }));
  });
});
