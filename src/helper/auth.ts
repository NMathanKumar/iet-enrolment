/**
 * `sub` of the checked access token. Take the user only from here, never from path or body
 * (/test-takers/v1/me, not /{userId}). Return 404 for another user's record.
 */
export function getUserId(claims: Record<string, string | undefined>): string {
  const userId: string | undefined = claims.sub;
  if (!userId) {
    /** Not a client error: the route has no Cognito authorizer, so no token was checked */
    throw new Error('No user in the request: add the route to the test-takers audience');
  }
  return userId;
}

/**
 * Who did it, for the createdBy / modifiedBy fields: `{user pool id}:{sub}` of the checked access token.
 * The pool id is the last segment of the `iss` claim (https://cognito-idp.{region}.amazonaws.com/{pool id})
 */
export function getAuditUserId(claims: Record<string, string | undefined>): string {
  const userPoolId: string | undefined = claims.iss?.split('/').pop();
  if (!userPoolId) {
    /** Not a client error, as in getUserId: a Cognito access token always has `iss` */
    throw new Error('No issuer in the request: add the route to the test-takers audience');
  }
  return `${userPoolId}:${getUserId(claims)}`;
}

/** modifiedBy of a change that the payment provider reported: there is no user in such a request */
export const PAYMENT_PROVIDER_AUDIT_USER_ID = 'payment-provider';

/** modifiedBy of a change that follows an event of SpeakNow: there is no user in an event */
export const SPEAK_NOW_AUDIT_USER_ID = 'speak-now';

/** modifiedBy of a change that follows an event of iet-identity-verification-ms */
export const IDENTITY_VERIFICATION_AUDIT_USER_ID = 'identity-verification';

/** modifiedBy of a change made through a development route: there is no token, so no user to name */
export const DEVELOPMENT_AUDIT_USER_ID = 'development';
