import { randomUUID } from 'node:crypto';
import { CustomAttributeType, Entity } from 'electrodb';
import { getUserId } from '../../helper/auth';
import { getEnv } from '../../helper/environment';
import { NotFound } from '../../helper/http-error';
import { auditAttributes, createdBy } from '../audit';
import { client, now } from '../dynamodb';
import { agreementsAttribute, testTakerAttributes } from './attributes';
import { Preferences, UserProfile, UserProfileStatus } from './model';

/**
 * The user-profiles table (per the TD): table index PK `id` (uuid), `sub-index` GSI PK `sub`. The single-attribute
 * templates keep the stored keys as the raw `id` / `sub` values. Enums use CustomAttributeType so a row reads back
 * as a UserProfile with no casts.
 */
export const profile = new Entity(
  {
    model: {
      entity: 'userProfile',
      version: '1',
      service: 'enrolment',
    },
    attributes: {
      id: {
        type: 'string',
        required: true,
        default: () => randomUUID(),
      },
      ...testTakerAttributes,
      /** What the test taker accepted at sign-up */
      agreements: agreementsAttribute,
      /** Settings the client keeps. A new profile gets an empty map, so one setting can be written without the others */
      preferences: {
        type: 'map',
        required: true,
        default: () => ({}),
        properties: {
          hasSeenGuide: { type: 'boolean' },
        },
      },
      status: {
        type: CustomAttributeType<UserProfileStatus>('string'),
        required: true,
        default: UserProfileStatus.ACTIVE,
      },
      deletionRequestedOn: {
        type: 'string',
      },
      ...auditAttributes,
    },
    indexes: {
      byId: {
        pk: {
          field: 'id',
          composite: ['id'],
          template: '${id}',
        },
      },
      bySub: {
        index: 'sub-index',
        pk: {
          field: 'sub',
          composite: ['sub'],
          template: '${sub}',
        },
      },
    },
  },
  {
    client,
    table: getEnv('USER_PROFILES_TABLE'),
  }
);

/** My profile, resolved from the Cognito sub via the sub-index GSI. undefined if I haven't registered one */
export async function getUserProfileBySub(sub: string): Promise<UserProfile | undefined> {
  const { data } = await profile.query.bySub({ sub }).go();
  return data[0];
}

/** The profile of the signed-in user (the token `sub`). 404 if they haven't registered one */
export async function requireUserProfile(claims: Record<string, string | undefined>): Promise<UserProfile> {
  const sub: string = getUserId(claims);
  const existing: UserProfile | undefined = await getUserProfileBySub(sub);
  if (!existing) {
    throw NotFound('No profile for the signed-in user. Register it with POST /test-takers/v1/me');
  }
  return existing;
}

/** create() adds attribute_not_exists on the id, so a fresh profile never overwrites an existing one */
export async function createUserProfile(
  input: Pick<
    UserProfile,
    | 'sub'
    | 'givenName'
    | 'familyName'
    | 'email'
    | 'dateOfBirth'
    | 'gender'
    | 'guardianDetails'
    | 'agreements'
    | 'preferences'
  >,
  auditUserId: string
): Promise<UserProfile> {
  const { data } = await profile
    .create({
      ...input,
      ...createdBy(auditUserId),
    })
    .go();
  return data;
}

/**
 * Sets the given fields; an undefined field is left as it is.
 * A preference is written alone, by its path (preferences.hasSeenGuide), so the other preferences are not touched.
 * A profile made before preferences existed has no map to write into: it gets the whole map once
 */
export async function updateUserProfile(
  existing: Pick<UserProfile, 'id'> & { preferences?: Preferences },
  input: Pick<UserProfile, 'email' | 'gender'>,
  preferences: Preferences,
  auditUserId: string
): Promise<UserProfile> {
  const fields = profile.patch({ id: existing.id }).set({
    ...input,
    modifiedBy: auditUserId,
  });
  const changes = existing.preferences
    ? fields.data((attributes, { set }) => {
        if (preferences.hasSeenGuide !== undefined) {
          set(attributes.preferences.hasSeenGuide, preferences.hasSeenGuide);
        }
      })
    : fields.set({ preferences });
  const { data } = await changes.go({ response: 'all_new' });
  return data;
}

export async function requestUserProfileDeletion(id: string, auditUserId: string): Promise<UserProfile> {
  const { data } = await profile
    .patch({ id })
    .set({
      deletionRequestedOn: now(),
      modifiedBy: auditUserId,
    })
    .go({ response: 'all_new' });
  return data;
}
