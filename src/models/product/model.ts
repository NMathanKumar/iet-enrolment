import { z } from 'zod';

export const ProductStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;

export type ProductStatus = (typeof ProductStatus)[keyof typeof ProductStatus];

/** The schemas are the one description of the model: the types and the OpenAPI response schemas come from them */
export const productStatusSchema = z.enum(ProductStatus).meta({
  id: 'ProductStatus',
  description: 'Lifecycle state of a product',
});

/** A test that can be bought */
export const productSchema = z.object({
  id: z.string().describe('Unique identifier of the product'),
  name: z.string().describe('HST, MST or LST'),
  description: z.string().optional().describe('Human-readable description of the product'),
  status: productStatusSchema,
});

/** The price as the API shows it */
export const feeSchema = z
  .object({
    country: z.string().describe('ISO 3166-1 alpha-3, e.g. AUS, USA, IND'),
    currency: z.string().describe('ISO 4217, e.g. AUD, USD, INR'),
    basePrice: z.number().describe('The base price in the given currency'),
  })
  .meta({
    id: 'Fee',
    description: 'The price of a product in a given country',
  });

/** GET /public/v1/products item: a product with its fees */
export const productWithFeesSchema = productSchema
  .extend({
    fees: z.array(feeSchema).describe('The price of the product in each supported country'),
  })
  .meta({
    id: 'ProductWithFees',
    description: 'A product and its price in each country',
  });

export type Product = z.infer<typeof productSchema>;
export type ProductWithFees = z.infer<typeof productWithFeesSchema>;

/** Price of a product in one country, as stored. Keyed by productId + country */
export interface Fee extends z.infer<typeof feeSchema> {
  productId: string;
}
