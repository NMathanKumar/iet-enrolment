/**
 * AWS for the tests of the handlers: no call leaves the process. Import this file first in a test file: it sets
 * the environment variables that the handlers and the repositories read when they are imported.
 * DynamoDB is a list of rows per table, with as much of the query language as ElectroDB uses here. SSM answers
 * every parameter with `value of <name>`, Cognito with the email of `cognito`, and SQS keeps the messages in `queue`
 */
import { mock } from 'node:test';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { SsmParameter } from '../../shared/ssm';
import type { ApiGatewayHandler, LambdaEvent } from '../../src/api/types';
import { client } from '../../src/models/dynamodb';

Object.assign(process.env, {
  USER_PROFILES_TABLE: 'user-profiles',
  CATALOGUE_TABLE: 'catalogue',
  ENROLMENTS_TABLE: 'enrolments',
  USER_POOL_ID: 'pool-1',
  PURCHASE_LIMIT_COUNT: '5',
  PURCHASE_LIMIT_WINDOW_DAYS: '30',
  TEST_TAKER_PORTAL_URL: 'https://portal.test',
  STRIPE_EVENTS_QUEUE_URL: 'https://sqs.test/stripe-events',
  [SsmParameter.STRIPE_SECRET_KEY]: 'stripe/secret-key',
  [SsmParameter.STRIPE_PUBLISHABLE_KEY]: 'stripe/publishable-key',
  [SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET]: 'stripe/webhook-signing-secret',
  ELIGIBILITY_IPQS_URL: 'https://ipqualityscore.com/api/json/ip',
  [SsmParameter.IPQS_API_KEY]: 'eligibility/ipqs-api-key',
  [SsmParameter.ELIGIBILITY_SUPPORTED_COUNTRIES]: 'eligibility/supported-countries',
});

/** The handlers log every request: the output of the tests stays readable without it */
for (const method of ['log', 'warn', 'error'] as const) {
  mock.method(console, method, () => undefined);
}

type Row = Record<string, unknown>;

interface Command {
  constructor: { name: string };
  input: {
    TableName: string;
    Key?: Row;
    Item?: Row;
    KeyConditionExpression?: string;
    UpdateExpression?: string;
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Row;
  };
}

/** The rows of every table, by the name of the table. A test can read them and put rows of its own */
export const tables: Record<string, Row[]> = {};

const rowsOf = (table: string): Row[] => (tables[table] ??= []);

const hasKey = (row: Row, key: Row = {}): boolean => Object.entries(key).every(([name, value]) => row[name] === value);

/** `#pk = :pk and begins_with(#sk1, :sk1)`: the row has the values of the key condition */
function satisfies(row: Row, { KeyConditionExpression = '', ...input }: Command['input']): boolean {
  const names = input.ExpressionAttributeNames ?? {};
  const values = input.ExpressionAttributeValues ?? {};
  const equal = [...KeyConditionExpression.matchAll(/(#\w+) = (:\w+)/g)];
  const prefixed = [...KeyConditionExpression.matchAll(/begins_with\((#\w+), (:\w+)\)/g)];
  return (
    equal.every(([, name, value]) => row[names[name]] === values[value]) &&
    prefixed.every(([, name, value]) => String(row[names[name]]).startsWith(String(values[value])))
  );
}

/** `SET #a = :a, #b.#c = :c REMOVE #d`: changes the row in place */
function update(row: Row, input: Command['input']): void {
  const names = input.ExpressionAttributeNames ?? {};
  const values = input.ExpressionAttributeValues ?? {};
  const [, set = '', remove = ''] = /^(?:SET (.*?))?(?: ?REMOVE (.*))?$/.exec(input.UpdateExpression ?? '') ?? [];
  for (const assignment of set.split(', ').filter(Boolean)) {
    const [path, value] = assignment.split(' = ');
    const fields: string[] = path.split('.').map((name) => names[name]);
    const last: string = fields.pop()!;
    const parent = fields.reduce((map, field) => map[field] as Row, row);
    parent[last] = values[value];
  }
  for (const name of remove.split(', ').filter(Boolean)) {
    delete row[names[name]];
  }
}

mock.method(client, 'send', async ({ constructor, input }: Command) => {
  const rows: Row[] = rowsOf(input.TableName);
  const found: Row | undefined = rows.find((row) => hasKey(row, input.Key));
  switch (constructor.name) {
    case 'GetCommand':
      return { Item: found };
    case 'PutCommand':
      rows.push(input.Item!);
      return {};
    case 'QueryCommand':
      return { Items: rows.filter((row) => satisfies(row, input)) };
    case 'UpdateCommand':
      update(found!, input);
      return { Attributes: found };
    default:
      throw new Error(`The fake DynamoDB does not know ${constructor.name}`);
  }
});

mock.method(SSMClient.prototype, 'send', async ({ input }: { input: { Name: string } }) => ({
  Parameter: { Value: input.Name === 'eligibility/supported-countries' ? 'AU,NZ,GB' : `value of ${input.Name}` },
}));

/** The address of a test caller: a clean one in Australia, so the purchase check lets the tests pass */
const TEST_SOURCE_IP = '203.0.113.1';

/** IPQS in the tests of the handlers: every address is clean and in Australia. A test of the check mocks its own */
mock.method(globalThis, 'fetch', async (url: string) => {
  if (!url.startsWith('https://ipqualityscore.com/')) {
    throw new Error(`The tests call no URL, but ${url} was called`);
  }
  return new Response(
    JSON.stringify({
      success: true,
      fraud_score: 0,
      country_code: 'AU',
      connection_type: 'Residential',
    })
  );
});

/** The email of every user of the pool. undefined: the user has no email */
export const cognito: { email?: string } = { email: 'ada@example.com' };

mock.method(CognitoIdentityProviderClient.prototype, 'send', async () => ({
  UserAttributes: cognito.email
    ? [
        {
          Name: 'email',
          Value: cognito.email,
        },
      ]
    : [],
}));

/** The bodies of the messages that were sent to SQS */
export const queue: string[] = [];

mock.method(SQSClient.prototype, 'send', async ({ input }: { input: { MessageBody: string } }) => {
  queue.push(input.MessageBody);
  return {};
});

/** The claims of an access token of the user `sub` */
export const claimsOf = (sub: string): Record<string, string> => ({
  sub,
  username: sub,
  iss: 'https://cognito-idp.ap-southeast-1.amazonaws.com/pool-1',
});

/** Calls a handler as API Gateway does and returns what the client sees */
export async function call<Body = any>(
  handler: ApiGatewayHandler,
  { claims = {}, path, body, rawBody, headers = {}, sourceIp = TEST_SOURCE_IP }: Partial<LambdaEvent> = {}
): Promise<{
  status: number;
  body: Body;
}> {
  const event = {
    body: rawBody ?? (body ? JSON.stringify(body) : null),
    headers,
    pathParameters: path ?? null,
    queryStringParameters: null,
    requestContext: {
      authorizer: { claims },
      identity: { sourceIp },
    },
  } as unknown as APIGatewayProxyEvent;
  const response = await handler(event, {} as Context);
  return {
    status: response.statusCode,
    body: JSON.parse(response.body) as Body,
  };
}
