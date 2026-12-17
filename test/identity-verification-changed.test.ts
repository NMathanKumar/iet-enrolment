import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { identityVerificationChangedEventSchema } from '../src/events/contract';
import { identityVerificationChanges, IdentityVerificationStatus } from '../src/models/enrolment/model';

const ENROLMENT_ID = 'e09011c8-ba71-4eb7-be29-1e8f25fd3809';

describe('identityVerificationChangedEventSchema', () => {
  /** The example of contracts/asyncAPI.yaml of iet-identity-verification-ms */
  const metadata = {
    eventId: '7118db4c2fd7ae21d3d14fa392d5a0d9',
    eventType: 'IdentityVerificationChanged',
  };
  const payload = {
    id: '7f3c2a10-9b6e-4d21-8a44-0c91e2b7d655',
    enrolmentId: ENROLMENT_ID,
    status: 'VERIFIED',
    reasonCode: '',
    createdOn: '2026-09-28T01:10:00.000Z',
  };
  const isValid = (changed: object): boolean =>
    identityVerificationChangedEventSchema.safeParse({
      metadata,
      payload: {
        ...payload,
        ...changed,
      },
    }).success;

  it('needs the attempt, its enrolment, a known status and the time', () => {
    assert.ok(isValid({}));
    assert.ok(
      isValid({
        status: 'FAILED',
        reasonCode: 'FACE_NOT_MATCHED',
      })
    );
    assert.ok(!isValid({ enrolmentId: 'not-a-uuid' }));
    assert.ok(!isValid({ status: 'MATCHED' }));
    assert.ok(!isValid({ createdOn: undefined }));
    assert.ok(!identityVerificationChangedEventSchema.safeParse({ payload }).success);
  });

  it('reads only its own fields: the event has more', () => {
    const withMore = {
      metadata,
      payload: {
        ...payload,
        faceMatchSimilarity: 99,
      },
    };
    assert.deepEqual(identityVerificationChangedEventSchema.parse(withMore), {
      metadata,
      payload,
    });
  });
});

describe('identityVerificationChanges', () => {
  const failed = {
    id: '7f3c2a10-9b6e-4d21-8a44-0c91e2b7d655',
    status: IdentityVerificationStatus.FAILED,
    reasonCode: 'FACE_NOT_MATCHED',
    createdOn: '2026-09-28T01:10:00.000Z',
  };
  const verified = {
    id: '2d0f6c3e-51a7-4c9b-b0e8-3a6d9f1c7e42',
    status: IdentityVerificationStatus.VERIFIED,
    createdOn: '2026-09-28T01:15:00.000Z',
  };

  it('saves the first attempt and a newer one', () => {
    assert.deepEqual(identityVerificationChanges({}, failed), { identityVerification: failed });
    assert.deepEqual(identityVerificationChanges({ identityVerification: failed }, verified), {
      identityVerification: verified,
    });
  });

  it('changes nothing for a repeated event and for an older attempt that comes late', () => {
    assert.equal(identityVerificationChanges({ identityVerification: failed }, failed), undefined);
    assert.equal(identityVerificationChanges({ identityVerification: verified }, failed), undefined);
  });
});
