import { z } from 'zod';
import { getUserId } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { enrolmentSchema } from '../../models/enrolment/model';
import { listEnrolmentsOfProfile } from '../../models/enrolment/repository';
import { getUserProfileBySub } from '../../models/user-profile/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

/** GET /test-takers/v1/me/enrolments: the signed-in user's enrolments, newest first. [] without a profile */
export const getTestTakerMeEnrolments: ApiGatewayHandler = restApiHandler(
  {
    response: z.array(enrolmentSchema),
    summary: 'List the enrolments of the signed-in test taker',
  },
  async ({ claims }) => {
    const profile = await getUserProfileBySub(getUserId(claims));
    return profile ? listEnrolmentsOfProfile(profile.id) : [];
  }
);

if (import.meta.main) {
  /** Needs the table names in .env and a real user id */
  void runLocally(getTestTakerMeEnrolments, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
    },
  });
}
