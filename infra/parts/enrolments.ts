import {
  AppFunction,
  Audience,
  AudienceApi,
  Classification,
  HttpMethod,
  LambdaNetwork,
} from '@idp-education/iet-cdk/constructs';
import { Stage } from '@idp-education/iet-cdk/contracts';
import { resourceName } from '@idp-education/iet-cdk/env';
import { AttributeType, BillingMode, StreamViewType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { RemovalPolicy, Tags } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';
import { EligibilityEnvironment, PurchaseLimitEnvironment } from '../utils';
import { EligibilityParameters } from './eligibility-parameters';
import { Products } from './products';

export interface EnrolmentsProps {
  config: StageConfig;
  api: AudienceApi;
  network: LambdaNetwork;
  /** The handlers resolve the signed-in user to their profile */
  userProfilesTable: Table;
  /** The product and its fee are copied into the enrolment */
  products: Products;
}

/**
 * The test taker's enrolments (MSP-2668): the table keyed by `id` with a `userProfileId-index` GSI, and
 * POST / GET /test-takers/v1/me/enrolments and PATCH …/{enrolmentId}/check-in-details behind the consumer Cognito
 * authorizer, plus the development tool PATCH /development/v1/enrolments/{enrolmentId}/status outside prod
 */
export class Enrolments extends Construct {
  readonly table: Table;

  constructor(scope: Construct, id: string, props: EnrolmentsProps) {
    super(scope, id);
    const { config, api, network, userProfilesTable, products } = props;

    this.table = new Table(this, 'EnrolmentsTable', {
      tableName: resourceName(config, config.names.tables.enrolments),
      partitionKey: {
        name: 'id',
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST,
      /** NEW_IMAGE: the pipe of EnrolmentEvents sends every change from the stream as EnrolmentChanged */
      stream: StreamViewType.NEW_IMAGE,
      removalPolicy: config.retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    /** Holds personal data: an enrolment keeps a copy of the profile */
    Tags.of(this.table).add('Classification', Classification.SENSITIVE);
    this.table.addGlobalSecondaryIndex({
      indexName: config.names.indexes.enrolmentsUserProfileId,
      partitionKey: {
        name: 'userProfileId',
        type: AttributeType.STRING,
      },
    });

    const environment: Record<string, string> = {
      ENROLMENTS_TABLE: this.table.tableName,
      USER_PROFILES_TABLE: userProfilesTable.tableName,
      ...products.environment(),
    };

    const eligibilityParameters = new EligibilityParameters(this, 'EligibilityParameters', { config });

    const createEnrolment = new AppFunction(this, 'CreateTestTakerMeEnrolment', {
      config,
      name: config.names.functions.createTestTakerMeEnrolment,
      entry: 'src/api/enrolments/post.ts',
      handler: 'createTestTakerMeEnrolment',
      environment: {
        ...environment,
        ...new PurchaseLimitEnvironment(config).environment,
        ...new EligibilityEnvironment(config).environment,
        ...eligibilityParameters.environment,
      },
      ...network,
    });
    const listEnrolments = new AppFunction(this, 'GetTestTakerMeEnrolments', {
      config,
      name: config.names.functions.getTestTakerMeEnrolments,
      entry: 'src/api/enrolments/get.ts',
      handler: 'getTestTakerMeEnrolments',
      environment,
      ...network,
    });

    const patchCheckInDetails = new AppFunction(this, 'PatchTestTakerMeEnrolmentCheckInDetails', {
      config,
      name: config.names.functions.patchTestTakerMeEnrolmentCheckInDetails,
      entry: 'src/api/enrolments/patch-check-in-details.ts',
      handler: 'patchTestTakerMeEnrolmentCheckInDetails',
      environment,
      ...network,
    });

    userProfilesTable.grantReadData(patchCheckInDetails);
    this.table.grantReadWriteData(patchCheckInDetails);
    userProfilesTable.grantReadData(createEnrolment);
    userProfilesTable.grantReadData(listEnrolments);
    products.table.grantReadData(createEnrolment);
    this.table.grantReadWriteData(createEnrolment);
    eligibilityParameters.grantRead(createEnrolment);
    this.table.grantReadData(listEnrolments);

    api.addRoute({
      method: HttpMethod.POST,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me/enrolments',
      handler: createEnrolment,
    });
    api.addRoute({
      method: HttpMethod.GET,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me/enrolments',
      handler: listEnrolments,
    });
    api.addRoute({
      method: HttpMethod.PATCH,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me/enrolments/{enrolmentId}/check-in-details',
      handler: patchCheckInDetails,
    });

    /** The development audience has no authorizer, so its routes and lambdas stay out of prod */
    if (config.stage !== Stage.PROD) {
      const patchStatus = new AppFunction(this, 'PatchEnrolmentStatus', {
        config,
        name: config.names.functions.patchEnrolmentStatus,
        entry: 'src/api/enrolments/patch-status.ts',
        handler: 'patchEnrolmentStatus',
        environment,
        ...network,
      });
      this.table.grantReadWriteData(patchStatus);
      api.addRoute({
        method: HttpMethod.PATCH,
        audience: Audience.DEVELOPMENT,
        path: 'v1/enrolments/{enrolmentId}/status',
        handler: patchStatus,
      });
    }
  }
}
