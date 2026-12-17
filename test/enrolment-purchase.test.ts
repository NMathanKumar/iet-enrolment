import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ErrorCode, HttpError } from '../src/helper/http-error';
import {
  assertPurchaseLimitNotReached,
  Enrolment,
  EnrolmentStatus,
  PaymentProvider,
  PaymentStatus,
} from '../src/models/enrolment/model';

type EnrolmentToCheck = Pick<Enrolment, 'product' | 'status' | 'payment'>;

const PRODUCT_ID = 'prod-001';
const OTHER_PRODUCT_ID = 'prod-002';

/** The limit of MSP-2772, as the lambdas get it from the stage config */
process.env.PURCHASE_LIMIT_COUNT = '5';
process.env.PURCHASE_LIMIT_WINDOW_DAYS = '30';

function enrolmentOf(productId: string, fields: Partial<EnrolmentToCheck> = {}): EnrolmentToCheck {
  return {
    product: {
      id: productId,
      name: 'HST',
      fee: {
        country: 'AUS',
        currency: 'AUD',
        basePrice: 89,
      },
    },
    status: EnrolmentStatus.IN_PROGRESS,
    ...fields,
  };
}

/** A payment with the given status. `receivedOn` is when the provider reported it: the moment of the purchase */
function paymentWith(status: PaymentStatus, receivedOn?: string): Pick<EnrolmentToCheck, 'payment'> {
  return {
    payment: {
      provider: PaymentProvider.STRIPE,
      status,
      amount: 89,
      currency: 'AUD',
      receivedOn,
    },
  };
}

/** A paid enrolment, bought at the given moment */
const boughtOn = (receivedOn: string, productId = PRODUCT_ID): EnrolmentToCheck =>
  enrolmentOf(productId, paymentWith(PaymentStatus.COMPLETED, receivedOn));

/** Asserts what the client sees: 409, the code of the reason and when the next purchase is possible */
const throwsLimitReached = (fn: () => unknown, nextEligibleAt: string) =>
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.statusCode, 409);
    assert.equal(
      error.message,
      "You've reached the limit of 5 test purchases within 30 days. You can purchase another test from {nextEligibleAt}."
    );
    assert.deepEqual(error.details, {
      title: 'Test purchase limit reached',
      code: ErrorCode.PURCHASE_LIMIT_REACHED,
      nextEligibleAt,
    });
    return true;
  });

describe('assertPurchaseLimitNotReached', () => {
  /** Tests bought on 1, 5, 10, 15 and 20 March */
  const firstOfMarch = '2026-03-01T10:00:00.000Z';
  const fiveInMarch = [
    boughtOn(firstOfMarch),
    boughtOn('2026-03-05T10:00:00.000Z'),
    boughtOn('2026-03-10T10:00:00.000Z'),
    boughtOn('2026-03-15T10:00:00.000Z'),
    boughtOn('2026-03-20T10:00:00.000Z'),
  ];
  /** 30 days after 1 March, to the millisecond: the first purchase leaves the window */
  const firstLeavesWindow = '2026-03-31T10:00:00.000Z';

  it('lets the first five tests be bought', () => {
    const twentyFifthOfMarch = new Date('2026-03-25T10:00:00.000Z');
    for (const bought of [0, 1, 2, 3, 4]) {
      assertPurchaseLimitNotReached(fiveInMarch.slice(0, bought), twentyFifthOfMarch);
    }
  });

  it('answers 409 for the sixth test, with the moment the oldest purchase leaves the window', () => {
    const twentyFifthOfMarch = new Date('2026-03-25T10:00:00.000Z');
    throwsLimitReached(() => assertPurchaseLimitNotReached(fiveInMarch, twentyFifthOfMarch), firstLeavesWindow);
  });

  it('counts a purchase until the last millisecond of its 30 days, and not after it', () => {
    const lastMoment = new Date('2026-03-31T09:59:59.999Z');
    throwsLimitReached(() => assertPurchaseLimitNotReached(fiveInMarch, lastMoment), firstLeavesWindow);
    assertPurchaseLimitNotReached(fiveInMarch, new Date(firstLeavesWindow));
  });

  it('counts the purchases of every product together', () => {
    const twoProducts = [
      boughtOn(firstOfMarch),
      boughtOn('2026-03-05T10:00:00.000Z'),
      boughtOn('2026-03-10T10:00:00.000Z', OTHER_PRODUCT_ID),
      boughtOn('2026-03-15T10:00:00.000Z', OTHER_PRODUCT_ID),
      boughtOn('2026-03-20T10:00:00.000Z', OTHER_PRODUCT_ID),
    ];
    const twentyFifthOfMarch = new Date('2026-03-25T10:00:00.000Z');
    throwsLimitReached(() => assertPurchaseLimitNotReached(twoProducts, twentyFifthOfMarch), firstLeavesWindow);
  });

  it('counts a purchase whatever happened to the enrolment later: confirmed, or the test taken', () => {
    const used = fiveInMarch.map((enrolment, index) => ({
      ...enrolment,
      status: index === 0 ? EnrolmentStatus.COMPLETED : EnrolmentStatus.CONFIRMED,
    }));
    const twentyFifthOfMarch = new Date('2026-03-25T10:00:00.000Z');
    throwsLimitReached(() => assertPurchaseLimitNotReached(used, twentyFifthOfMarch), firstLeavesWindow);
  });

  it('does not count an enrolment that is not paid: with no payment, a pending one and an expired one', () => {
    const notPaid = [
      enrolmentOf(PRODUCT_ID),
      enrolmentOf(PRODUCT_ID, paymentWith(PaymentStatus.PENDING)),
      enrolmentOf(PRODUCT_ID, paymentWith(PaymentStatus.EXPIRED, '2026-03-20T10:00:00.000Z')),
    ];
    const fourBought = fiveInMarch.slice(0, 4);
    assertPurchaseLimitNotReached([...notPaid, ...fourBought], new Date('2026-03-25T10:00:00.000Z'));
  });

  it('with more purchases than the limit, waits for as many of them to leave the window as it takes', () => {
    const secondLeavesWindow = '2026-04-04T10:00:00.000Z';
    const sixInMarch = [...fiveInMarch, boughtOn('2026-03-22T10:00:00.000Z')];
    const twentyFifthOfMarch = new Date('2026-03-25T10:00:00.000Z');
    throwsLimitReached(() => assertPurchaseLimitNotReached(sixInMarch, twentyFifthOfMarch), secondLeavesWindow);
    throwsLimitReached(
      () => assertPurchaseLimitNotReached(sixInMarch, new Date(firstLeavesWindow)),
      secondLeavesWindow
    );
  });
});
