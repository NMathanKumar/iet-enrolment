import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';

/** The one SQS client of a lambda */
const client = new SQSClient({});

/** Puts a message into the queue. The message is in the queue when the promise resolves; a failure throws */
export async function sendMessage(queueUrl: string, body: string): Promise<void> {
  const command = new SendMessageCommand({
    QueueUrl: queueUrl,
    MessageBody: body,
  });
  await client.send(command);
}
