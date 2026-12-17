import type { Context } from 'aws-lambda';
import type { ApiGatewayHandler, LambdaEvent } from '../api/types';
import { log } from './logger';

/** API Gateway always gives the address of the caller. A run by hand has none, so it is the machine itself */
const LOCAL_SOURCE_IP = '127.0.0.1';

/**
 * Runs a handler on your machine with AWS credentials from the environment (npm run local -- <handler file>).
 * Pass the parts of the request you need; claims stands in for the Cognito authorizer
 */
export async function runLocally(handler: ApiGatewayHandler, event: Partial<LambdaEvent> = {}): Promise<void> {
  const proxyEvent = {
    body: event.body ? JSON.stringify(event.body) : null,
    pathParameters: event.path ?? {},
    queryStringParameters: event.query ?? {},
    headers: event.headers ?? {},
    requestContext: {
      authorizer: { claims: event.claims ?? {} },
      identity: { sourceIp: event.sourceIp ?? LOCAL_SOURCE_IP },
    },
  };
  const result = await handler(proxyEvent as never, {} as Context);
  log('RESULT: ', result);
}
