import { call, claimsOf, cognito, tables } from './helpers/fake-aws';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { deleteTestTakerMe } from '../src/api/test-takers/delete';
import { getTestTakerMe } from '../src/api/test-takers/get';
import { createTestTakerMe } from '../src/api/test-takers/post';
import { updateTestTakerMe } from '../src/api/test-takers/put';

const claims = claimsOf('sub-ada');
const body = {
  givenName: 'Ada',
  familyName: 'Lovelace',
  dateOfBirth: '1990-01-01',
  termsAccepted: true,
  termsVersion: '2026-11',
};

afterEach(() => {
  tables['user-profiles'] = [];
  cognito.email = 'ada@example.com';
});

describe('the profile routes', () => {
  it('creates the profile with the sub of the token, the email of the pool and the accepted terms', async () => {
    const created = await call(createTestTakerMe, {
      claims,
      body,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.sub, 'sub-ada');
    assert.equal(created.body.email, 'ada@example.com');
    assert.equal(created.body.createdBy, 'pool-1:sub-ada');
    assert.equal(created.body.agreements[0].version, '2026-11');
    assert.equal(tables['user-profiles'].length, 1);
  });

  it('keeps the guardian of a test taker under 18, with the terms the guardian accepted', async () => {
    const guardian = {
      name: 'Anne Lovelace',
      dateOfBirth: '1980-01-01',
      email: 'anne@example.com',
      relationship: 'mother',
      termsAccepted: true,
      termsVersion: '2026-11',
    };
    const minor = {
      ...body,
      dateOfBirth: `${new Date().getUTCFullYear() - 10}-01-01`,
      guardian,
    };
    const created = await call(createTestTakerMe, {
      claims,
      body: minor,
    });
    assert.equal(created.body.guardianDetails.name, 'Anne Lovelace');
    assert.equal(created.body.guardianDetails.agreements.length, 1);
  });

  it('answers 409 for a second profile and 404 when the user of the pool has no email', async () => {
    await call(createTestTakerMe, {
      claims,
      body,
    });
    const second = await call(createTestTakerMe, {
      claims,
      body,
    });
    assert.equal(second.status, 409);

    cognito.email = undefined;
    const withoutEmail = await call(createTestTakerMe, {
      claims: claimsOf('sub-other'),
      body,
    });
    assert.equal(withoutEmail.status, 404);
  });

  it('returns the profile with the email of the pool; 404 without a profile', async () => {
    assert.equal((await call(getTestTakerMe, { claims })).status, 404);
    await call(createTestTakerMe, {
      claims,
      body,
    });
    cognito.email = 'new@example.com';
    const found = await call(getTestTakerMe, { claims });
    assert.equal(found.body.email, 'new@example.com');
    assert.equal(found.body.givenName, 'Ada');
  });

  it('changes only the gender and the guide flag', async () => {
    await call(createTestTakerMe, {
      claims,
      body,
    });
    const changed = await call(updateTestTakerMe, {
      claims,
      body: {
        gender: 'FEMALE',
        hasSeenGuide: true,
      },
    });
    assert.equal(changed.body.gender, 'FEMALE');
    assert.deepEqual(changed.body.preferences, { hasSeenGuide: true });

    const rejected = await call(updateTestTakerMe, {
      claims,
      body: { givenName: 'Eve' },
    });
    assert.equal(rejected.status, 400);
  });

  it('gives a profile that was made before the preferences its first ones', async () => {
    await call(createTestTakerMe, {
      claims,
      body,
    });
    delete tables['user-profiles'][0].preferences;
    const changed = await call(updateTestTakerMe, {
      claims,
      body: { hasSeenGuide: true },
    });
    assert.deepEqual(changed.body.preferences, { hasSeenGuide: true });
  });

  it('saves the date of the deletion request once', async () => {
    await call(createTestTakerMe, {
      claims,
      body,
    });
    const requested = await call(deleteTestTakerMe, { claims });
    assert.ok(requested.body.deletionRequestedOn);
    const repeated = await call(deleteTestTakerMe, { claims });
    assert.equal(repeated.body.deletionRequestedOn, requested.body.deletionRequestedOn);
  });
});
