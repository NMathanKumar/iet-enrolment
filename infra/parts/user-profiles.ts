import {
  AppFunction,
  Audience,
  AudienceApi,
  Classification,
  HttpMethod,
  LambdaNetwork,
} from '@idp-education/iet-cdk/constructs';
import { resourceName } from '@idp-education/iet-cdk/env';
import { AttributeType, BillingMode, StreamViewType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { IUserPool } from 'aws-cdk-lib/aws-cognito';
import { RemovalPolicy, Tags } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';

export interface UserProfilesProps {
  config: StageConfig;
  api: AudienceApi;
  /** The shared consumer pool: the handlers read the signed-in user's email from it */
  consumerUserPool: IUserPool;
  /** VPC settings applied to every lambda here (empty → outside a VPC) */
  network: LambdaNetwork;
}

/**
 * The test taker's own profile (the "me" model — the user is the token `sub`, never a path id). Per the TD the table
 * is keyed by `id` (uuid) with a `sub-index` GSI on `sub`, so enrolments reference the profile by `id`. Routes behind
 * the consumer Cognito authorizer: GET / POST / PUT / DELETE /test-takers/v1/me.
 */
export class UserProfiles extends Construct {
  readonly table: Table;

  constructor(scope: Construct, id: string, { config, api, consumerUserPool, network }: UserProfilesProps) {
    super(scope, id);

    const subIndexName: string = config.names.indexes.userProfilesSub;

    this.table = new Table(this, 'UserProfilesTable', {
      tableName: resourceName(config, config.names.tables.userProfiles),
      /** Stable profile id (uuid); enrolments reference it as userProfileId */
      partitionKey: {
        name: 'id',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST,
      /** NEW_IMAGE so a future EventBridge Pipe can publish UserProfileChangedEvent from the stream */
      stream: StreamViewType.NEW_IMAGE,
      removalPolicy: config.retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    /** Holds personal data: names, emails, dates of birth */
    Tags.of(this.table).add('Classification', Classification.SENSITIVE);

    /** Resolves the Cognito sub (from the access token) to the profile */
    this.table.addGlobalSecondaryIndex({
      indexName: subIndexName,
      partitionKey: {
        name: 'sub',
        type: AttributeType.STRING,
      },
    });

    const environment: Record<string, string> = {
      USER_POOL_ID: consumerUserPool.userPoolId,
      USER_PROFILES_TABLE: this.table.tableName,
      USER_PROFILES_SUB_INDEX: subIndexName,
    };

    const getTestTakerMe = new AppFunction(this, 'GetTestTakerMe', {
      config,
      name: config.names.functions.getTestTakerMe,
      entry: 'src/api/test-takers/get.ts',
      handler: 'getTestTakerMe',
      environment,
      ...network,
    });
    const createTestTakerMe = new AppFunction(this, 'CreateTestTakerMe', {
      config,
      name: config.names.functions.createTestTakerMe,
      entry: 'src/api/test-takers/post.ts',
      handler: 'createTestTakerMe',
      environment,
      ...network,
    });
    const updateTestTakerMe = new AppFunction(this, 'UpdateTestTakerMe', {
      config,
      name: config.names.functions.updateTestTakerMe,
      entry: 'src/api/test-takers/put.ts',
      handler: 'updateTestTakerMe',
      environment,
      ...network,
    });

    const deleteTestTakerMe = new AppFunction(this, 'DeleteTestTakerMe', {
      config,
      name: config.names.functions.deleteTestTakerMe,
      entry: 'src/api/test-takers/delete.ts',
      handler: 'deleteTestTakerMe',
      environment,
      ...network,
    });

    /** Reads resolve the profile through the GSI, so every handler needs read access to the table and its index */
    this.table.grantReadData(getTestTakerMe);
    this.table.grantReadWriteData(createTestTakerMe);
    this.table.grantReadWriteData(updateTestTakerMe);
    this.table.grantReadWriteData(deleteTestTakerMe);

    /** getTestTakerMe / createTestTakerMe / updateTestTakerMe fill in the email from the pool */
    for (const fn of [getTestTakerMe, createTestTakerMe, updateTestTakerMe]) {
      consumerUserPool.grant(fn, 'cognito-idp:AdminGetUser');
    }

    api.addRoute({
      method: HttpMethod.GET,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me',
      handler: getTestTakerMe,
    });
    api.addRoute({
      method: HttpMethod.POST,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me',
      handler: createTestTakerMe,
    });
    api.addRoute({
      method: HttpMethod.PUT,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me',
      handler: updateTestTakerMe,
    });
    api.addRoute({
      method: HttpMethod.DELETE,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me',
      handler: deleteTestTakerMe,
    });
  }
}
