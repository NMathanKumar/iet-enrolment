import { CustomAttributeType, Entity } from 'electrodb';
import { getEnv } from '../../helper/environment';
import { client, requiredString } from '../dynamodb';
import { priceAttributes, productIdentityAttributes } from './attributes';
import { Fee, Product, ProductStatus } from './model';

const table: string = getEnv('CATALOGUE_TABLE');

/**
 * Single-table catalogue: products and their fees share one partition, told apart by the sort key.
 *   pk CATALOGUE, sk PRODUCT#prod-001       → product
 *   pk CATALOGUE, sk FEE#prod-001#AUS       → its price in Australia
 * The catalogue is a handful of read-only rows, so one partition is fine and every read is a key lookup or query.
 * The rows are written outside this service (by hand for now), so they have no ElectroDB markers:
 * every read passes ignoreOwnership
 */
const CATALOGUE_PK = {
  field: 'pk',
  composite: [],
  template: 'CATALOGUE',
  casing: 'none',
} as const;

export const product = new Entity(
  {
    model: {
      entity: 'product',
      version: '1',
      service: 'enrolment',
    },
    attributes: {
      ...productIdentityAttributes,
      description: {
        type: 'string',
      },
      status: {
        type: CustomAttributeType<ProductStatus>('string'),
        required: true,
      },
    },
    indexes: {
      catalogue: {
        pk: CATALOGUE_PK,
        sk: {
          field: 'sk',
          composite: ['id'],
          template: 'PRODUCT#${id}',
          casing: 'none',
        },
      },
    },
  },
  {
    client,
    table,
  }
);

export const fee = new Entity(
  {
    model: {
      entity: 'fee',
      version: '1',
      service: 'enrolment',
    },
    attributes: {
      productId: requiredString,
      ...priceAttributes,
    },
    indexes: {
      catalogue: {
        pk: CATALOGUE_PK,
        sk: {
          field: 'sk',
          composite: ['productId', 'country'],
          template: 'FEE#${productId}#${country}',
          casing: 'none',
        },
      },
    },
  },
  {
    client,
    table,
  }
);

const QUERY_OPTIONS = {
  pages: 'all',
  ignoreOwnership: true,
} as const;

/** sk begins_with PRODUCT# */
export async function listProducts(): Promise<Product[]> {
  const { data } = await product.query.catalogue({}).go(QUERY_OPTIONS);
  return data;
}

/** sk begins_with FEE# */
export async function listFees(): Promise<Fee[]> {
  const { data } = await fee.query.catalogue({}).go(QUERY_OPTIONS);
  return data;
}

export async function getProduct(id: string): Promise<Product | undefined> {
  const { data } = await product.get({ id }).go({ ignoreOwnership: true });
  return data ?? undefined;
}

/** sk begins_with FEE#<productId># */
export async function getFeesOfProduct(productId: string): Promise<Fee[]> {
  const { data } = await fee.query.catalogue({ productId }).go(QUERY_OPTIONS);
  return data;
}
