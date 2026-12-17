import { getAuditUserId } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { userProfileSchema } from '../../models/user-profile/model';
import { requestUserProfileDeletion, requireUserProfile } from '../../models/user-profile/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

/**
 * DELETE /test-takers/v1/me: request account deletion. Only flags the profile; a repeat keeps the first date.
 * TODO (PRD 2.1 "Delete account request"): confirmation email, hand-off to IDP admin with statuses,
 * PII removal here and in Cognito, audit events.
 */
export const deleteTestTakerMe: ApiGatewayHandler = restApiHandler(
  {
    response: userProfileSchema,
    summary: 'Request deletion of the account',
    errors: [404],
  },
  async ({ claims }) => {
    const existing = await requireUserProfile(claims);
    if (existing.deletionRequestedOn) {
      return existing;
    }
    const auditUserId = getAuditUserId(claims);
    return requestUserProfileDeletion(existing.id, auditUserId);
  }
);

if (import.meta.main) {
  /** Needs USER_PROFILES_TABLE in .env and a real user id */
  void runLocally(deleteTestTakerMe, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
  });
}
