import { z } from 'zod';
import { runLocally } from '../../helper/run-locally';
import { ProductStatus, productWithFeesSchema } from '../../models/product/model';
import { listFees, listProducts } from '../../models/product/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

/** GET /public/v1/products: active products with their price in each country. No token */
export const getProducts: ApiGatewayHandler = restApiHandler(
  {
    response: z.array(productWithFeesSchema),
    summary: 'List the active products with their price in each country',
  },
  async () => {
    /** Both come back sorted by the sort key, so products are already in id order */
    const [products, fees] = await Promise.all([listProducts(), listFees()]);
    return products
      .filter(({ status }) => status === ProductStatus.ACTIVE)
      .map(({ id, name, description, status }) => ({
        id,
        name,
        description,
        status,
        fees: fees
          .filter(({ productId }) => productId === id)
          .map(({ country, currency, basePrice }) => ({
            country,
            currency,
            basePrice,
          })),
      }));
  }
);

if (import.meta.main) {
  /** Needs CATALOGUE_TABLE in .env */
  void runLocally(getProducts);
}
