import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { enrolmentAcknowledgedEventSchema } from '../src/events/contract';
import {
  acknowledgementChanges,
  EnrolmentStatus,
  Payment,
  PaymentProvider,
  PaymentStatus,
} from '../src/models/enrolment/model';

const ENROLMENT_ID = 'e09011c8-ba71-4eb7-be29-1e8f25fd3809';
const SPEAK_NOW_ID = '5b9e2d41-73c8-4a0f-9e16-d8a2c4f7b350';
const TEST_URL = 'https://test.example.com/t/1';

function paymentWith(status: PaymentStatus): Payment {
  return {
    provider: PaymentProvider.STRIPE,
    status,
    amount: 89,
    currency: 'AUD',
    checkoutSessionId: 'cs_1',
  };
}

describe('enrolmentAcknowledgedEventSchema', () => {
  /** The example of contracts/asyncAPI.yaml */
  const metadata = {
    eventId: '7c0f3a52-9d1e-4b6a-8f27-3e5d1c9a4b10',
    eventType: 'EnrolmentAcknowledged',
    source: 'speak-now',
    resourceId: ENROLMENT_ID,
    eventDateTime: 1790553590,
  };
  const payload = {
    externalSystemId: ENROLMENT_ID,
    id: SPEAK_NOW_ID,
    testUrl: TEST_URL,
  };
  const isValid = (changed: object): boolean =>
    enrolmentAcknowledgedEventSchema.safeParse({
      metadata,
      payload: {
        ...payload,
        ...changed,
      },
    }).success;

  it('needs the id of the enrolment and the link of the test; the id of SpeakNow is optional', () => {
    assert.ok(isValid({}));
    assert.ok(isValid({ id: undefined }));
    assert.ok(!isValid({ externalSystemId: undefined }));
    assert.ok(!isValid({ externalSystemId: 'not-a-uuid' }));
    assert.ok(!isValid({ testUrl: undefined }));
    assert.ok(!enrolmentAcknowledgedEventSchema.safeParse({ payload }).success);
  });

  it('takes only an https link', () => {
    for (const testUrl of ['http://test.example.com/t/1', 'javascript:alert(1)', 'test.example.com/t/1', '']) {
      assert.ok(!isValid({ testUrl }), testUrl);
    }
  });

  it('reads only its own fields: the sender can add others', () => {
    const withMore = {
      metadata,
      payload: {
        ...payload,
        assessmentId: 1790168052076350,
      },
    };
    assert.deepEqual(enrolmentAcknowledgedEventSchema.parse(withMore), {
      metadata,
      payload,
    });
  });
});

describe('acknowledgementChanges', () => {
  const now = new Date('2026-11-23T12:00:00.000Z');
  const answer = {
    externalSystemId: SPEAK_NOW_ID,
    testUrl: TEST_URL,
  };
  /** The payment opened the test window */
  const paid = {
    status: EnrolmentStatus.IN_PROGRESS,
    payment: paymentWith(PaymentStatus.COMPLETED),
    testWindow: {
      opensOn: '2026-11-20T12:00:00.000Z',
      closesOn: '2026-12-11T12:00:00.000Z',
    },
  };
  const confirmed = {
    ...paid,
    status: EnrolmentStatus.CONFIRMED,
    acknowledgement: {
      ...answer,
      createdOn: '2026-11-20T12:00:00.000Z',
      modifiedOn: '2026-11-20T12:00:00.000Z',
    },
  };

  it('confirms a paid enrolment and saves the acknowledgement: the test window of the payment stays', () => {
    assert.deepEqual(acknowledgementChanges(paid, answer, now), {
      status: EnrolmentStatus.CONFIRMED,
      acknowledgement: {
        ...answer,
        createdOn: '2026-11-23T12:00:00.000Z',
        modifiedOn: '2026-11-23T12:00:00.000Z',
      },
    });
  });

  it('opens the test window of an enrolment that was paid before the payment opened it', () => {
    const paidWithNoWindow = {
      status: paid.status,
      payment: paid.payment,
    };
    assert.deepEqual(acknowledgementChanges(paidWithNoWindow, answer, now), {
      status: EnrolmentStatus.CONFIRMED,
      testWindow: {
        opensOn: '2026-11-23T12:00:00.000Z',
        closesOn: '2026-12-14T12:00:00.000Z',
      },
      acknowledgement: {
        ...answer,
        createdOn: '2026-11-23T12:00:00.000Z',
        modifiedOn: '2026-11-23T12:00:00.000Z',
      },
    });
  });

  it('changes nothing for an enrolment that is not paid', () => {
    assert.equal(acknowledgementChanges({ status: EnrolmentStatus.IN_PROGRESS }, answer, now), undefined);
    for (const status of [PaymentStatus.PENDING, PaymentStatus.EXPIRED, PaymentStatus.FAILED]) {
      const notPaid = {
        status: EnrolmentStatus.IN_PROGRESS,
        payment: paymentWith(status),
      };
      assert.equal(acknowledgementChanges(notPaid, answer, now), undefined);
    }
  });

  it('changes nothing for a repeated acknowledgement with the same link', () => {
    assert.equal(acknowledgementChanges(confirmed, answer, now), undefined);
  });

  it('saves only the new acknowledgement for a confirmed enrolment: the status and the test window stay', () => {
    const newAnswer = {
      ...answer,
      testUrl: 'https://test.example.com/t/2',
    };
    assert.deepEqual(acknowledgementChanges(confirmed, newAnswer, now), {
      acknowledgement: {
        ...newAnswer,
        createdOn: '2026-11-20T12:00:00.000Z',
        modifiedOn: '2026-11-23T12:00:00.000Z',
      },
    });
  });

  it('changes nothing for a completed enrolment, also with another link', () => {
    const completed = {
      ...confirmed,
      status: EnrolmentStatus.COMPLETED,
    };
    const newAnswer = {
      ...answer,
      testUrl: 'https://test.example.com/t/2',
    };
    assert.equal(acknowledgementChanges(completed, newAnswer, now), undefined);
  });
});
