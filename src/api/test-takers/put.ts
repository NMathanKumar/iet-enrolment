import { getAuditUserId } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { userProfileSchema } from '../../models/user-profile/model';
import { requireUserProfile, updateUserProfile } from '../../models/user-profile/repository';
import { requireUserEmail } from '../../models/users.model';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { updateUserProfileBody } from './contract';

/**
 * PUT /test-takers/v1/me: update the editable fields of the signed-in test taker's profile (consumer pool),
 * 404 if not registered. The email is not editable: it mirrors the pool and is refreshed here
 */
export const updateTestTakerMe: ApiGatewayHandler = restApiHandler(
  {
    body: updateUserProfileBody,
    response: userProfileSchema,
    summary: 'Update the editable fields of the profile',
    errors: [404],
  },
  async ({ claims, body }) => {
    const existing = await requireUserProfile(claims);
    const auditUserId = getAuditUserId(claims);
    const email = await requireUserEmail(claims);
    return updateUserProfile(
      existing,
      {
        email,
        gender: body.gender,
      },
      { hasSeenGuide: body.hasSeenGuide },
      auditUserId
    );
  }
);

if (import.meta.main) {
  /** Needs USER_POOL_ID + USER_PROFILES_TABLE in .env and a real user id */
  void runLocally(updateTestTakerMe, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
    body: {
      gender: 'FEMALE',
    },
  });
}
