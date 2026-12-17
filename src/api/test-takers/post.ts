import { getAuditUserId, getUserId } from '../../helper/auth';
import { Conflict } from '../../helper/http-error';
import { runLocally } from '../../helper/run-locally';
import { Agreement, AgreementType, userProfileSchema } from '../../models/user-profile/model';
import { createUserProfile, getUserProfileBySub } from '../../models/user-profile/repository';
import { requireUserEmail } from '../../models/users.model';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { createUserProfileBody } from './contract';

/**
 * POST /test-takers/v1/me: register the signed-in test taker's profile (consumer pool).
 * sub and email come from the token/pool, not the body. 409 if a profile already exists.
 * The test taker accepts the terms, and one under 18 comes with a guardian who accepts them too (the contract
 * checks both); the time of every agreement is set here
 */
export const createTestTakerMe: ApiGatewayHandler = restApiHandler(
  {
    body: createUserProfileBody,
    response: userProfileSchema,
    status: 201,
    summary: 'Register the profile of the signed-in test taker',
    errors: [409],
  },
  async ({ claims, body }) => {
    const sub: string = getUserId(claims);
    if (await getUserProfileBySub(sub)) {
      throw Conflict('A profile already exists for the signed-in user');
    }

    const { guardian } = body;
    const auditUserId = getAuditUserId(claims);
    const email = await requireUserEmail(claims);

    const acceptedOn = new Date().toISOString();
    /** The request is flat (termsAccepted, termsVersion); the profile keeps it as an item of the agreements */
    const termsOf = (version: string): Agreement[] => [
      {
        type: AgreementType.TERMS_AND_CONDITIONS,
        version,
        acceptedOn,
      },
    ];
    const guardianDetails = guardian && {
      name: guardian.name,
      dateOfBirth: guardian.dateOfBirth,
      email: guardian.email,
      relationship: guardian.relationship,
      agreements: termsOf(guardian.termsVersion),
    };
    return createUserProfile(
      {
        sub,
        email,
        givenName: body.givenName,
        familyName: body.familyName,
        dateOfBirth: body.dateOfBirth,
        gender: body.gender,
        preferences: { hasSeenGuide: body.hasSeenGuide },
        guardianDetails,
        agreements: termsOf(body.termsVersion),
      },
      auditUserId
    );
  }
);

if (import.meta.main) {
  /** Needs USER_POOL_ID + USER_PROFILES_TABLE in .env and a real user id */
  void runLocally(createTestTakerMe, {
    claims: {
      sub: '<user id>',
      username: '<user id>',
      iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/<user pool id>',
    },
    body: {
      givenName: 'Ada',
      familyName: 'Lovelace',
      dateOfBirth: '1990-01-01',
      gender: 'FEMALE',
      termsAccepted: true,
      termsVersion: '2026-11',
    },
  });
}
