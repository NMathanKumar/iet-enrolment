import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { getUserId } from '../helper/auth';
import { getEnv } from '../helper/environment';
import { NotFound } from '../helper/http-error';

const client = new CognitoIdentityProviderClient({});

type Claims = Record<string, string | undefined>;

/**
 * The verified email of the signed-in user. The access token has `sub` but no email, so it is read from the pool.
 * undefined if unset
 */
export async function getUserEmail(claims: Claims): Promise<string | undefined> {
  const username: string = claims.username ?? getUserId(claims);
  const result = await client.send(
    new AdminGetUserCommand({
      UserPoolId: getEnv('USER_POOL_ID'),
      Username: username,
    })
  );
  return result.UserAttributes?.find((attribute) => attribute.Name === 'email')?.Value;
}

/** The pool is the source of truth for the email; a profile is never stored without one. 404 if the user has none */
export async function requireUserEmail(claims: Claims): Promise<string> {
  const email: string | undefined = await getUserEmail(claims);
  if (!email) {
    throw NotFound('No email on the Cognito user');
  }
  return email;
}
