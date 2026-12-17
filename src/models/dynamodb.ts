import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/** The one DynamoDB client of a lambda: every repository passes it to its ElectroDB entities */
export const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/** ISO-8601, UTC: the format of every timestamp in the tables */
export const now = (): string => new Date().toISOString();

/** The most common ElectroDB attribute */
export const requiredString = {
  type: 'string',
  required: true,
} as const;
