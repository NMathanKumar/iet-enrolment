import {
  AppFunction,
  Audience,
  AudienceApi,
  Classification,
  HttpMethod,
  LambdaNetwork,
} from '@idp-education/iet-cdk/constructs';
import { resourceName } from '@idp-education/iet-cdk/env';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { RemovalPolicy, Tags } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';

export interface ProductsProps {
  config: StageConfig;
  api: AudienceApi;
  network: LambdaNetwork;
}

/**
 * Product catalogue: one single-table (products + fees) and the public GET /public/v1/products.
 * The table starts empty; see src/models/product/repository.ts for the key layout of the rows
 */
export class Products extends Construct {
  readonly table: Table;

  constructor(scope: Construct, id: string, { config, api, network }: ProductsProps) {
    super(scope, id);

    this.table = new Table(this, 'CatalogueTable', {
      tableName: resourceName(config, config.names.tables.catalogue),
      partitionKey: {
        name: 'pk',
        type: AttributeType.STRING,
      },
      sortKey: {
        name: 'sk',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: config.retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    /** Public data: the products and their fees */
    Tags.of(this.table).add('Classification', Classification.UNCLASSIFIED);

    const getProducts = new AppFunction(this, 'GetProducts', {
      config,
      name: config.names.functions.getProducts,
      entry: 'src/api/products/get.ts',
      handler: 'getProducts',
      environment: this.environment(),
      ...network,
    });
    this.table.grantReadData(getProducts);

    api.addRoute({
      method: HttpMethod.GET,
      audience: Audience.PUBLIC,
      path: 'v1/products',
      handler: getProducts,
    });
  }

  /** Table name for the lambdas that read the catalogue */
  environment(): Record<string, string> {
    return { CATALOGUE_TABLE: this.table.tableName };
  }
}
