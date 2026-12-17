import { runLocally } from '../../helper/run-locally';
import { userProfileSchema } from '../../models/user-profile/model';
import { requireUserProfile } from '../../models/user-profile/repository';
import { getUserEmail } from '../../models/users.model';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

/**
 * GET /test-takers/v1/me: the signed-in test taker's profile (consumer pool).
 * The email mirrors the pool, so it's refreshed from Cognito on read
 */
export const getTestTakerMe: ApiGatewayHandler = restApiHandler(
  {
    response: userProfileSchema,
    summary: 'Get the profile of the signed-in test taker',
    errors: [404],
  },
  async ({ claims }) => {
    const profile = await requireUserProfile(claims);
    const poolEmail = await getUserEmail(claims);
    return {
      ...profile,
      email: poolEmail ?? profile.email,
    };
  }
);

if (import.meta.main) {
  /** Needs USER_POOL_ID + USER_PROFILES_TABLE in .env and a real user id */
  void runLocally(getTestTakerMe, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
    },
  });
}
