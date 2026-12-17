import { assertEligibleToPurchase } from '../../eligibility/eligibility';
import { getAuditUserId } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { assertPurchaseLimitNotReached, enrolmentSchema } from '../../models/enrolment/model';
import { createEnrolment, listEnrolmentsOfProfile } from '../../models/enrolment/repository';
import { buildEnrolment } from '../../models/enrolment/snapshot';
import { getFeesOfProduct, getProduct } from '../../models/product/repository';
import { requireUserProfile } from '../../models/user-profile/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { createEnrolmentBody } from './contract';

/**
 * The country whose price every enrolment gets, for now. The client does not choose it: a client could send any
 * country and get any price.
 * TODO: take the country of the user (where and how is still to be decided) and drop this constant
 */
const PRICE_COUNTRY = 'AUS';

/**
 * POST /test-takers/v1/me/enrolments: a new IN_PROGRESS enrolment for the signed-in user. 404 without a profile or
 * for an unknown product, 409 PURCHASE_LIMIT_REACHED when the user has bought too many tests.
 * Before anything is saved the IP address is checked (SD: eligibility check): 409 with the code VPN_OR_PROXY_DETECTED
 * or COUNTRY_NOT_AVAILABLE, and 503 when the check can not decide. The order of the SD is kept:
 * the IP address, the country, the purchase limit, then the save. The profile and the product are read first: a call that
 * would be a 404 anyway does not cost a paid lookup in IPQS
 * Every call makes a new enrolment, also when the user has one for the product that is not paid: to go on with
 * that one, the client takes it from GET …/enrolments
 */
export const createTestTakerMeEnrolment: ApiGatewayHandler = restApiHandler(
  {
    body: createEnrolmentBody,
    response: enrolmentSchema,
    status: 201,
    summary: 'Create an enrolment for the signed-in test taker',
    errors: [404, 409, 503],
  },
  async ({ claims, body, sourceIp }) => {
    const auditUserId = getAuditUserId(claims);
    const profile = await requireUserProfile(claims);
    const [product, fees, existingEnrolments] = await Promise.all([
      getProduct(body.productId),
      getFeesOfProduct(body.productId),
      listEnrolmentsOfProfile(profile.id),
    ]);
    const enrolment = buildEnrolment(profile, product, fees, PRICE_COUNTRY);
    await assertEligibleToPurchase(sourceIp);
    assertPurchaseLimitNotReached(existingEnrolments);
    return createEnrolment(enrolment, auditUserId);
  }
);

if (import.meta.main) {
  /** Needs the table names and the purchase limit in .env, and a real user id */
  void runLocally(createTestTakerMeEnrolment, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
    body: {
      productId: 'prod-001',
    },
  });
}
