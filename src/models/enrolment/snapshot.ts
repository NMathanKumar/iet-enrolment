import { BadRequest, NotFound } from '../../helper/http-error';
import { Fee, Product, ProductStatus } from '../product/model';
import { UserProfile } from '../user-profile/model';
import { Enrolment } from './model';

/**
 * The new enrolment's data: copies of the profile, the product and its fee in the given country, so later changes
 * to any of them don't touch it. 404 for an unknown or inactive product, 400 when it has no price in that country
 */
export function buildEnrolment(
  profile: UserProfile,
  product: Product | undefined,
  fees: Fee[],
  country: string
): Pick<Enrolment, 'userProfileId' | 'userProfile' | 'product'> {
  if (!product || product.status !== ProductStatus.ACTIVE) {
    throw NotFound('No such product. See GET /public/v1/products');
  }
  const fee: Fee | undefined = fees.find((item) => item.country === country);
  if (!fee) {
    throw BadRequest(`Product ${product.id} has no price in ${country}`);
  }
  const { id, sub, givenName, familyName, email, dateOfBirth, gender, guardianDetails } = profile;
  const guardianCopy = guardianDetails && { ...guardianDetails };
  return {
    userProfileId: id,
    userProfile: {
      id,
      sub,
      givenName,
      familyName,
      email,
      dateOfBirth,
      gender,
      guardianDetails: guardianCopy,
    },
    product: {
      id: product.id,
      name: product.name,
      fee: {
        country: fee.country,
        currency: fee.currency,
        basePrice: fee.basePrice,
      },
    },
  };
}
