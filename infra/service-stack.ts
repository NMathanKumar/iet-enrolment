import {
  Api,
  AudienceApi,
  applyStackTags,
  importConsumerUserPool,
  importIntegrationBus,
  lambdaNetwork,
  LambdaNetwork,
} from '@idp-education/iet-cdk/constructs';
import { IUserPool } from 'aws-cdk-lib/aws-cognito';
import { IEventBus } from 'aws-cdk-lib/aws-events';
import { CfnOutput, Stack, StackProps } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { StageConfig } from './environments/types';
import { EnrolmentEvents } from './parts/enrolment-events';
import { Enrolments } from './parts/enrolments';
import { EventListener } from './parts/event-listener';
import { Health } from './parts/health';
import { Products } from './parts/products';
import { Payments } from './parts/payments';
import { UserProfiles } from './parts/user-profiles';

export interface ServiceStackProps extends StackProps {
  config: StageConfig;
}

/**
 * IET Enrolment microservice (Test Taker Portal backend).
 * Owns its own data and API; reads the shared Cognito pool and integration bus from the shared stack via SSM.
 * Business setup lives in infra/parts; the constructs stay generic
 */
export class ServiceStack extends Stack {
  readonly api: Api;

  constructor(scope: Construct, id: string, props: ServiceStackProps) {
    super(scope, id, {
      description: `${props.config.serviceName}: test-taker profile, product catalogue and enrolment API`,
      ...props,
    });
    const { config } = props;

    /** Mandatory IDP tags on every resource (iet-cdk) */
    applyStackTags(this, config);

    /** The shared stack's resources this service only reads (Cognito pool + integration bus), from SSM */
    const consumerUserPool: IUserPool = importConsumerUserPool(this, config);
    const integrationBus: IEventBus = importIntegrationBus(this, config);

    /** The existing VPC of the account (config.vpc); lambdas run in its private subnets */
    const network: LambdaNetwork = lambdaNetwork(this, config);

    /** REST API; the test-takers audience trusts the shared consumer pool */
    this.api = new Api(this, 'Api', {
      config,
      name: config.names.api,
    });
    const api = new AudienceApi(this.api, config, consumerUserPool);

    /** Two user lambdas behind the Cognito authorizer, backed by this service's DynamoDB table */
    const userProfiles = new UserProfiles(this, 'UserProfiles', {
      config,
      api,
      consumerUserPool,
      network,
    });

    /** Public product catalogue and the test taker's enrolments */
    const products = new Products(this, 'Products', {
      config,
      api,
      network,
    });
    const enrolments = new Enrolments(this, 'Enrolments', {
      config,
      api,
      network,
      userProfilesTable: userProfiles.table,
      products,
    });

    /** The payment of an enrolment through Stripe, and the Stripe webhook */
    new Payments(this, 'Payments', {
      config,
      api,
      network,
      userProfilesTable: userProfiles.table,
      enrolmentsTable: enrolments.table,
    });

    /** Public health check (no authorizer): GET /public/v1/health → 200 */
    new Health(this, 'Health', {
      config,
      api,
      network,
    });

    /** EnrolmentChanged out, EnrolmentAcknowledged in: the way of an enrolment to SpeakNow and back */
    new EnrolmentEvents(this, 'EnrolmentEvents', {
      config,
      integrationBus,
      network,
      enrolmentsTable: enrolments.table,
    });

    /** The test subscriber on the shared integration bus */
    new EventListener(this, 'EventListener', {
      config,
      integrationBus,
      network,
    });

    /** The generated execute-api URL is always available; the friendly domain only when configured */
    new CfnOutput(this, 'ApiUrl', {
      value: this.api.restApi.url,
      description: 'API Gateway execute-api URL',
    });
    if (this.api.customDomainUrl) {
      new CfnOutput(this, 'ApiCustomDomainUrl', {
        value: this.api.customDomainUrl,
        description: 'Friendly API custom domain URL',
      });
    }
  }
}
