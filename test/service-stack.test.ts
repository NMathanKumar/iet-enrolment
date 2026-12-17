import assert from 'node:assert/strict';
import { test } from 'node:test';
import { App } from 'aws-cdk-lib/core';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildConfig } from '../infra/environments/env-builder';
import { ServiceStack } from '../infra/service-stack';

function synth(stage = 'dev') {
  const config = buildConfig(stage);
  const app = new App();
  const stack = new ServiceStack(app, `${config.serviceName}-${stage}`, {
    config,
    env: {
      account: '123456789012',
      region: config.awsRegion,
    },
  });
  return Template.fromStack(stack);
}

test('creates the user profiles table keyed by id with a sub-index GSI', () => {
  const template = synth();
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'iet-enrolment-ms-user-profiles-v2-dev',
    KeySchema: [
      {
        AttributeName: 'id',
        KeyType: 'HASH',
      },
    ],
    GlobalSecondaryIndexes: Match.arrayWith([
      Match.objectLike({
        IndexName: 'sub-index',
        KeySchema: [
          {
            AttributeName: 'sub',
            KeyType: 'HASH',
          },
        ],
      }),
    ]),
  });
});

test('has the lambdas: profile, catalogue, enrolments, payments, health and the event logger', () => {
  const template = synth();
  const names: string[] = [
    'iet-enrolment-ms-get-testTakerMe-v1-dev',
    'iet-enrolment-ms-post-testTakerMe-v1-dev',
    'iet-enrolment-ms-put-testTakerMe-v1-dev',
    'iet-enrolment-ms-delete-testTakerMe-v1-dev',
    'iet-enrolment-ms-get-products-v1-dev',
    'iet-enrolment-ms-post-testTakerMeEnrolment-v1-dev',
    'iet-enrolment-ms-get-testTakerMeEnrolments-v1-dev',
    'iet-enrolment-ms-patch-testTakerMeCheckInDetails-v1-dev',
    'iet-enrolment-ms-patch-enrolmentStatus-v1-dev',
    'iet-enrolment-ms-on-enrolmentAcknowledged-v1-dev',
    'iet-enrolment-ms-on-verificationChanged-v1-dev',
    'iet-enrolment-ms-post-testTakerMePayment-v1-dev',
    'iet-enrolment-ms-post-stripeWebhook-v1-dev',
    'iet-enrolment-ms-process-stripeEvents-v1-dev',
    'iet-enrolment-ms-get-health-v1-dev',
    'iet-enrolment-ms-on-integrationEvent-v1-dev',
  ];
  /** The list names every lambda of the stack: a new lambda must be added to it */
  template.resourceCountIs('AWS::Lambda::Function', names.length);
  for (const name of names) {
    template.hasResourceProperties('AWS::Lambda::Function', { FunctionName: name });
  }
});

test('gives the purchase limit only to the lambdas that check it: the new enrolment and its payment', () => {
  const template = synth();
  const functions = Object.values(template.findResources('AWS::Lambda::Function'));
  const withLimit = functions.filter(
    ({ Properties }) => 'PURCHASE_LIMIT_COUNT' in (Properties.Environment?.Variables ?? {})
  );
  assert.equal(withLimit.length, 2);
  for (const name of ['post-testTakerMeEnrolment-v1', 'post-testTakerMePayment-v1']) {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `iet-enrolment-ms-${name}-dev`,
      Environment: {
        Variables: Match.objectLike({
          PURCHASE_LIMIT_COUNT: '5',
          PURCHASE_LIMIT_WINDOW_DAYS: '30',
        }),
      },
    });
  }
});

test('gives the purchase check only to the new enrolment lambda, with its settings and its parameters', () => {
  const template = synth();
  const functions = Object.values(template.findResources('AWS::Lambda::Function'));
  const withCheck = functions.filter(
    ({ Properties }) => 'ELIGIBILITY_CACHE_SECONDS' in (Properties.Environment?.Variables ?? {})
  );
  assert.equal(withCheck.length, 1);
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-post-testTakerMeEnrolment-v1-dev',
    Environment: {
      Variables: Match.objectLike({
        ELIGIBILITY_FRAUD_SCORE_THRESHOLD: '90',
        ELIGIBILITY_CACHE_SECONDS: '300',
        ELIGIBILITY_IPQS_URL: 'https://ipqualityscore.com/api/json/ip',
        IPQS_API_KEY_PARAMETER: '/iet/dev/enrolment-ms/eligibility/ipqs-api-key',
        ELIGIBILITY_SUPPORTED_COUNTRIES_PARAMETER: '/iet/dev/enrolment-ms/eligibility/supported-countries',
      }),
    },
  });
});

test('lets the purchase check read only the eligibility parameters of its own stack', () => {
  const policies = Object.values(synth().findResources('AWS::IAM::Policy'));
  const readers = policies.filter(({ Properties }) =>
    JSON.stringify(Properties.PolicyDocument).includes('enrolment-ms/eligibility/*')
  );
  assert.equal(readers.length, 1);
  const statements: PolicyStatement[] = readers[0].Properties.PolicyDocument.Statement;
  const grant = statements.find(({ Resource }) => JSON.stringify(Resource).includes('eligibility/*'));
  assert.equal(grant?.Action, 'ssm:GetParameter');
});
test('keeps the development status tool out of prod', () => {
  const functions = Object.values(synth('prod').findResources('AWS::Lambda::Function'));
  const names: string[] = functions.map(({ Properties }) => String(Properties.FunctionName));
  assert.ok(names.some((name) => name.includes('patch-testTakerMeCheckInDetails')));
  assert.ok(!names.some((name) => name.includes('patch-enrolmentStatus')));
});

test('allows the browser to call the API from the deployed dev frontend and from localhost, but not in prod', () => {
  const devOrigins = 'http://localhost:5173,http://localhost:8443,https://testtaker.dev-iet.idp.com';
  synth().hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-get-testTakerMe-v1-dev',
    Environment: { Variables: Match.objectLike({ ALLOWED_ORIGINS: devOrigins }) },
  });
  synth('prod').hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-get-testTakerMe-v1-prod',
    Environment: { Variables: Match.objectLike({ ALLOWED_ORIGINS: '' }) },
  });
});

test('keeps products and fees in one catalogue table (pk + sk), created empty', () => {
  const template = synth();
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'iet-enrolment-ms-catalogue-dev',
    KeySchema: [
      {
        AttributeName: 'pk',
        KeyType: 'HASH',
      },
      {
        AttributeName: 'sk',
        KeyType: 'RANGE',
      },
    ],
  });
  /** No seed: the stack writes no rows */
  template.resourceCountIs('Custom::AWS', 0);
});

test('creates the enrolments table with a userProfileId GSI and a stream', () => {
  const template = synth();
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'iet-enrolment-ms-enrolments-dev',
    KeySchema: [
      {
        AttributeName: 'id',
        KeyType: 'HASH',
      },
    ],
    StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
    GlobalSecondaryIndexes: [
      Match.objectLike({
        IndexName: 'userProfileId-index',
        KeySchema: [
          {
            AttributeName: 'userProfileId',
            KeyType: 'HASH',
          },
        ],
      }),
    ],
  });
});

test('serves products without a token and enrolments only behind the Cognito authorizer', () => {
  const template = synth();
  const resources = template.findResources('AWS::ApiGateway::Resource');
  const resourceId = (pathPart: string): string => {
    const [id] = Object.entries(resources).find(([, { Properties }]) => Properties.PathPart === pathPart) ?? [];
    assert.ok(id, `no ${pathPart} resource`);
    return id;
  };
  const methods = Object.values(template.findResources('AWS::ApiGateway::Method'));
  const authOf = (pathPart: string, method: string) =>
    methods.find(
      ({ Properties }) => Properties.HttpMethod === method && Properties.ResourceId.Ref === resourceId(pathPart)
    )?.Properties.AuthorizationType;

  assert.equal(authOf('products', 'GET'), 'NONE');
  assert.equal(authOf('enrolments', 'POST'), 'COGNITO_USER_POOLS');
  assert.equal(authOf('enrolments', 'GET'), 'COGNITO_USER_POOLS');
  assert.equal(authOf('check-in-details', 'PATCH'), 'COGNITO_USER_POOLS');
  /** The development tool has no authorizer, which is why it must stay out of prod */
  assert.equal(authOf('status', 'PATCH'), 'NONE');
  assert.equal(authOf('payments', 'POST'), 'COGNITO_USER_POOLS');
  /** Stripe has no token of ours: the handler checks the Stripe signature */
  assert.equal(authOf('stripe', 'POST'), 'NONE');
});

test('tells only the payment lambdas where the Stripe parameters are, and lets them read only those', () => {
  const template = synth();
  for (const name of ['post-testTakerMePayment-v1', 'post-stripeWebhook-v1', 'process-stripeEvents-v1']) {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `iet-enrolment-ms-${name}-dev`,
      Environment: {
        Variables: Match.objectLike({
          STRIPE_SECRET_KEY_PARAMETER: '/iet/dev/enrolment-ms/stripe/secret-key',
          STRIPE_PUBLISHABLE_KEY_PARAMETER: '/iet/dev/enrolment-ms/stripe/publishable-key',
          STRIPE_WEBHOOK_SIGNING_SECRET_PARAMETER: '/iet/dev/enrolment-ms/stripe/webhook-signing-secret',
        }),
      },
    });
  }
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-post-testTakerMePayment-v1-dev',
    Environment: { Variables: Match.objectLike({ TEST_TAKER_PORTAL_URL: 'https://testtaker.dev-iet.idp.com' }) },
  });

  const functions = Object.values(template.findResources('AWS::Lambda::Function'));
  const withStripe = functions.filter(({ Properties }) =>
    Object.keys(Properties.Environment?.Variables ?? {}).some((name) => name.startsWith('STRIPE_'))
  );
  assert.equal(withStripe.length, 3);

  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  const statements = policies.flatMap(({ Properties }) => Properties.PolicyDocument.Statement as PolicyStatement[]);
  /** The reading of the eligibility parameters is another statement: the test above is about it */
  const ssmStatements = statements.filter(({ Action, Resource }) => {
    return JSON.stringify(Action).includes('ssm:') && !JSON.stringify(Resource).includes('/eligibility/');
  });
  assert.equal(ssmStatements.length, 3);
  for (const { Action, Resource } of ssmStatements) {
    assert.equal(Action, 'ssm:GetParameter');
    assert.match(JSON.stringify(Resource), /:parameter\/iet\/dev\/enrolment-ms\/stripe\/\*"/);
  }
});

test('puts a queue with a dead-letter queue between the Stripe webhook and the lambda that changes payments', () => {
  const template = synth();
  template.hasResourceProperties('AWS::SQS::Queue', {
    QueueName: 'iet-enrolment-ms-stripe-events-dev',
    /** Six times the timeout of the lambda behind it */
    VisibilityTimeout: 180,
    RedrivePolicy: {
      deadLetterTargetArn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PaymentsStripeEventsDlq'), 'Arn'] },
      maxReceiveCount: 5,
    },
    Tags: Match.arrayWith([tag('Classification', 'sensitive')]),
  });
  template.hasResourceProperties('AWS::SQS::Queue', {
    QueueName: 'iet-enrolment-ms-stripe-events-dlq-dev',
    MessageRetentionPeriod: 14 * 24 * 60 * 60,
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-process-stripeEvents-v1-dev',
    Timeout: 30,
    Environment: { Variables: Match.objectLike({ ENROLMENTS_TABLE: Match.anyValue() }) },
  });
  template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
    EventSourceArn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PaymentsStripeEventsQueue'), 'Arn'] },
    BatchSize: 10,
    /** Only the failed events of a batch come back */
    FunctionResponseTypes: ['ReportBatchItemFailures'],
  });
});

test('lets the Stripe webhook only fill the queue: it has no access to the tables', () => {
  const template = synth();
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-post-stripeWebhook-v1-dev',
    Timeout: 29,
    Environment: {
      Variables: Match.objectLike({
        STRIPE_EVENTS_QUEUE_URL: Match.anyValue(),
        ENROLMENTS_TABLE: Match.absent(),
      }),
    },
  });
  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  const webhookPolicies = policies.filter(({ Properties }) =>
    JSON.stringify(Properties.Roles).includes('PaymentsPostStripeWebhook')
  );
  assert.equal(webhookPolicies.length, 1);
  const statements = webhookPolicies[0].Properties.PolicyDocument.Statement as PolicyStatement[];
  const actions: string[] = statements.flatMap(({ Action }) => Action as string | string[]);
  assert.ok(actions.includes('sqs:SendMessage'));
  assert.ok(!actions.some((action) => action.startsWith('dynamodb:')));
});

test('puts a Cognito authorizer on the API', () => {
  const template = synth();
  template.hasResourceProperties('AWS::ApiGateway::Authorizer', { Type: 'COGNITO_USER_POOLS' });
});

test('exposes a public health GET with no authorizer', () => {
  const template = synth();
  /** The health method sits on the /public/v1/health resource and carries no authorizer */
  template.hasResourceProperties('AWS::ApiGateway::Resource', { PathPart: 'health' });
  template.hasResourceProperties('AWS::ApiGateway::Method', {
    HttpMethod: 'GET',
    AuthorizationType: 'NONE',
  });
});

test('subscribes the logger lambda to an EventBridge bus', () => {
  const template = synth();
  /** The rule is attached to an imported bus (EventBusName set), not the default bus */
  template.hasResourceProperties('AWS::Events::Rule', {
    EventBusName: Match.anyValue(),
    Targets: Match.anyValue(),
  });
});

test('sends every change of the enrolments table to the bus as EnrolmentChanged, through a pipe', () => {
  const template = synth();
  template.resourceCountIs('AWS::Pipes::Pipe', 1);
  template.hasResourceProperties('AWS::Pipes::Pipe', {
    Name: 'iet-enrolment-ms-enrolment-changed-dev',
    /** The stream of the enrolments table, straight to a bus: no lambda in between */
    Source: { 'Fn::GetAtt': [Match.stringLikeRegexp('^EnrolmentsEnrolmentsTable'), 'StreamArn'] },
    Enrichment: Match.absent(),
    SourceParameters: {
      DynamoDBStreamParameters: {
        BatchSize: 1,
        StartingPosition: 'LATEST',
        MaximumRetryAttempts: 3,
        DeadLetterConfig: { Arn: Match.anyValue() },
      },
      FilterCriteria: { Filters: [{ Pattern: '{"eventName":["INSERT","MODIFY"]}' }] },
    },
    TargetParameters: {
      EventBridgeEventBusParameters: {
        DetailType: 'EnrolmentChanged',
        Source: 'iet-enrolment-ms',
      },
      /** The template makes { metadata, payload } from the stream record */
      InputTemplate: Match.stringLikeRegexp(
        '^\\{"metadata":\\{"eventId":"<\\$\\.eventID>","eventType":"EnrolmentChanged".*"payload":\\{"id":"<\\$\\.dynamodb\\.NewImage\\.id\\.S>"'
      ),
    },
  });
  template.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'iet-enrolment-ms-enrolment-changed-dlq-dev' });
});

test('lets the pipe only read the stream, put events and fill its dead-letter queue', () => {
  const template = synth();
  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  const pipePolicies = policies.filter(({ Properties }) =>
    JSON.stringify(Properties.Roles).includes('EnrolmentChangedPipeRole')
  );
  assert.equal(pipePolicies.length, 1);
  const statements = pipePolicies[0].Properties.PolicyDocument.Statement as PolicyStatement[];
  const actions: string[] = statements.flatMap(({ Action }) => Action as string | string[]).sort();
  assert.deepEqual(actions, [
    'dynamodb:DescribeStream',
    'dynamodb:GetRecords',
    'dynamodb:GetShardIterator',
    'dynamodb:ListStreams',
    'events:PutEvents',
    'sqs:GetQueueAttributes',
    'sqs:GetQueueUrl',
    'sqs:SendMessage',
  ]);
});

test('confirms an enrolment only on EnrolmentAcknowledged, with a dead-letter queue for the failures', () => {
  const template = synth();
  template.hasResourceProperties('AWS::Events::Rule', {
    Name: 'iet-enrolment-ms-enrolment-acknowledged-to-listener-dev',
    EventBusName: Match.anyValue(),
    EventPattern: { 'detail-type': ['EnrolmentAcknowledged'] },
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-on-enrolmentAcknowledged-v1-dev',
    Environment: { Variables: Match.objectLike({ ENROLMENTS_TABLE: Match.anyValue() }) },
    DeadLetterConfig: { TargetArn: Match.anyValue() },
  });
  template.hasResourceProperties('AWS::SQS::Queue', {
    QueueName: 'iet-enrolment-ms-enrolment-acknowledged-dlq-dev',
  });
});

test('saves an identity verification attempt on IdentityVerificationChanged, with a dead-letter queue', () => {
  const template = synth();
  template.hasResourceProperties('AWS::Events::Rule', {
    Name: 'iet-enrolment-ms-verification-to-listener-dev',
    EventBusName: Match.anyValue(),
    EventPattern: { 'detail-type': ['IdentityVerificationChanged'] },
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-on-verificationChanged-v1-dev',
    Environment: { Variables: Match.objectLike({ ENROLMENTS_TABLE: Match.anyValue() }) },
    DeadLetterConfig: { TargetArn: Match.anyValue() },
  });
  template.hasResourceProperties('AWS::SQS::Queue', {
    QueueName: 'iet-enrolment-ms-identity-verification-changed-dlq-dev',
  });
});

test('gives the API the friendly custom domain with an ACM cert and a Route53 alias', () => {
  const template = synth();
  /** DNS-validated ACM certificate for the friendly domain */
  template.hasResourceProperties('AWS::CertificateManager::Certificate', {
    DomainName: 'api-enrolment.dev-iet.idp.com',
    ValidationMethod: 'DNS',
  });
  /** Regional API Gateway custom domain */
  template.hasResourceProperties('AWS::ApiGateway::DomainName', {
    DomainName: 'api-enrolment.dev-iet.idp.com',
    EndpointConfiguration: { Types: ['REGIONAL'] },
  });
  /** Base path mapping from the domain to the REST API's stage (stage set explicitly) */
  template.resourceCountIs('AWS::ApiGateway::BasePathMapping', 1);
  template.hasResourceProperties('AWS::ApiGateway::BasePathMapping', {
    DomainName: Match.anyValue(),
    RestApiId: Match.anyValue(),
    Stage: Match.anyValue(),
  });
  /** Route53 A-record alias pointing the domain at the gateway */
  template.hasResourceProperties('AWS::Route53::RecordSet', {
    Name: 'api-enrolment.dev-iet.idp.com.',
    Type: 'A',
  });
});

test('the personal stage is a stack of one developer, tied to no account and no VPC', () => {
  const config = buildConfig('personal', 'eMah');
  assert.equal(config.awsAccount, undefined);
  assert.equal(config.vpc, undefined);
  assert.equal(config.owner, 'eMah');

  const stack = new ServiceStack(new App(), 'PersonalStage', {
    config,
    env: {
      account: '123456789012',
      region: config.awsRegion,
    },
  });
  const template = Template.fromStack(stack);
  template.hasResourceProperties('AWS::DynamoDB::Table', { TableName: 'iet-enrolment-ms-enrolments-eMah' });
  template.resourceCountIs('AWS::ApiGateway::DomainName', 0);
  template.resourceCountIs('AWS::CertificateManager::Certificate', 0);
});

/** A statement of an IAM policy in the template */
interface PolicyStatement {
  Action: unknown;
  Resource: unknown;
}

test('creates no SSM parameter: the Stripe keys are put into SSM by hand and are not in the repository', () => {
  for (const stage of ['dev', 'sit', 'uat', 'prod']) {
    synth(stage).resourceCountIs('AWS::SSM::Parameter', 0);
  }
});

test('a shared stage has no owner', () => {
  assert.throws(() => buildConfig('sit', 'eMah'), /The sit stage is shared and has no owner/);
  assert.throws(() => buildConfig('dev', 'eMah'), /The dev stage is shared and has no owner/);
});

test('writes API access logs without the source IP', () => {
  const template = synth();
  template.hasResourceProperties('AWS::Logs::LogGroup', {
    LogGroupName: '/aws/apigateway/iet-enrolment-ms-api-gateway-dev/access',
  });
  const [stage] = Object.values(template.findResources('AWS::ApiGateway::Stage'));
  const format: string = stage.Properties.AccessLogSetting.Format;
  assert.match(format, /\$context.requestId/);
  assert.doesNotMatch(format, /sourceIp/);
});

test('gives a personal stack no API access log: its account may have no API Gateway logging role', () => {
  const stack = new ServiceStack(new App(), 'PersonalLogs', {
    config: buildConfig('personal', 'eMah'),
    env: {
      account: '123456789012',
      region: 'ap-southeast-1',
    },
  });
  const template = Template.fromStack(stack);
  const [stage] = Object.values(template.findResources('AWS::ApiGateway::Stage'));
  assert.equal(stage.Properties.AccessLogSetting, undefined);
  const logGroups = Object.values(template.findResources('AWS::Logs::LogGroup'));
  const accessLogGroups = logGroups.filter(({ Properties }) => String(Properties.LogGroupName).includes('/access'));
  assert.equal(accessLogGroups.length, 0);
});

/** A tag of a resource in the template, as CloudFormation has it */
function tag(key: string, value: string): object {
  return {
    Key: key,
    Value: value,
  };
}

test('gives every resource the IDP tags and a Name of its own', () => {
  const template = synth();
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-get-health-v1-dev',
    Tags: Match.arrayWith([
      tag('ApplicationService', 'LT IET Microservice: Enrolment'),
      tag('Environment', 'dev'),
      tag('Name', 'dev_iet_enrolment_ms_health_get_health'),
    ]),
  });
  template.hasResourceProperties('AWS::Logs::LogGroup', {
    LogGroupName: '/aws/lambda/iet-enrolment-ms-get-health-v1-dev',
    Tags: Match.arrayWith([tag('Name', 'dev_iet_enrolment_ms_health_get_health_logs')]),
  });
});

test('names the environment in the tags with the code of IDP: prd, not prod', () => {
  const template = synth('prod');
  template.hasResourceProperties('AWS::Lambda::Function', {
    FunctionName: 'iet-enrolment-ms-get-health-v1-prod',
    Tags: Match.arrayWith([tag('Environment', 'prd'), tag('Name', 'prd_iet_enrolment_ms_health_get_health')]),
  });
});

test('classifies the tables: personal data is sensitive, the catalogue is not', () => {
  const template = synth();
  const classifications: Record<string, string> = {
    'iet-enrolment-ms-user-profiles-v2-dev': 'sensitive',
    'iet-enrolment-ms-enrolments-dev': 'sensitive',
    'iet-enrolment-ms-catalogue-dev': 'unclassified',
  };
  template.resourceCountIs('AWS::DynamoDB::Table', Object.keys(classifications).length);
  for (const [tableName, classification] of Object.entries(classifications)) {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: tableName,
      Tags: Match.arrayWith([tag('Classification', classification)]),
    });
  }
});
