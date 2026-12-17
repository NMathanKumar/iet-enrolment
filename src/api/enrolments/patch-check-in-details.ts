import { getAuditUserId } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { checkInDetailsSchema, enrolmentSchema } from '../../models/enrolment/model';
import { requireEnrolmentOfProfile, updateEnrolment } from '../../models/enrolment/repository';
import { requireUserProfile } from '../../models/user-profile/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { enrolmentPath } from './contract';

/**
 * PATCH /test-takers/v1/me/enrolments/{enrolmentId}/check-in-details: save the "about you" answers the test taker
 * gives at check-in, before the identity verification (PRD 2.1, Onboarding). A repeat replaces the answers.
 * 404 without a profile, and for an enrolment that is unknown or belongs to another user
 */
export const patchTestTakerMeEnrolmentCheckInDetails: ApiGatewayHandler = restApiHandler(
  {
    path: enrolmentPath,
    body: checkInDetailsSchema,
    response: enrolmentSchema,
    summary: 'Save the check-in answers of an enrolment',
    errors: [404],
  },
  async ({ claims, path, body }) => {
    const auditUserId = getAuditUserId(claims);
    const profile = await requireUserProfile(claims);
    const existing = await requireEnrolmentOfProfile(path.enrolmentId, profile.id);
    const changes = { checkInDetails: body };
    return updateEnrolment(existing.id, changes, auditUserId);
  }
);

if (import.meta.main) {
  /** Needs the table names in .env, a real user id and the id of one of their enrolments */
  void runLocally(patchTestTakerMeEnrolmentCheckInDetails, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
    path: { enrolmentId: '<enrolment id>' },
    body: {
      countryOfResidence: 'AUS',
      firstLanguage: 'en',
      yearsOfEnglishEducation: 12,
      resultCountry: 'AUS',
    },
  });
}
