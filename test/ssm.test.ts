import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { SsmParameter } from '../shared/ssm';
import { getParameterValue } from '../src/helper/ssm';

/** Replaces the call to AWS: the test sees the commands and decides the answer */
function ssmAnswers(answer: object): { commands: GetParameterCommand[] } {
  const commands: GetParameterCommand[] = [];
  mock.method(SSMClient.prototype, 'send', async (command: GetParameterCommand) => {
    commands.push(command);
    return answer;
  });
  return { commands };
}

/** A parameter as SSM returns it */
function found(value: string): object {
  return {
    Parameter: {
      Value: value,
    },
  };
}

/** What the infra does: the environment variable of the parameter holds its name */
function nameInEnv(parameter: SsmParameter, name: string): void {
  process.env[parameter] = name;
}

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  Object.values(SsmParameter).forEach((parameter) => delete process.env[parameter]);
});

/** The cache lives as long as the module, so every test reads a parameter name of its own */
describe('getParameterValue', () => {
  it('reads the parameter named by the environment variable, decrypted', async () => {
    nameInEnv(SsmParameter.STRIPE_SECRET_KEY, '/iet/dev/enrolment-ms/first');
    const { commands } = ssmAnswers(found('one'));

    assert.equal(await getParameterValue(SsmParameter.STRIPE_SECRET_KEY), 'one');
    assert.deepEqual(commands[0].input, {
      Name: '/iet/dev/enrolment-ms/first',
      WithDecryption: true,
    });
  });

  it('asks SSM once and then answers from the cache', async () => {
    nameInEnv(SsmParameter.STRIPE_SECRET_KEY, '/iet/dev/enrolment-ms/cached');
    const { commands } = ssmAnswers(found('one'));

    assert.equal(await getParameterValue(SsmParameter.STRIPE_SECRET_KEY), 'one');
    assert.equal(await getParameterValue(SsmParameter.STRIPE_SECRET_KEY), 'one');
    assert.equal(commands.length, 1);
  });

  it('asks SSM again after the ttl that the caller gives, and not before', async () => {
    nameInEnv(SsmParameter.STRIPE_PUBLISHABLE_KEY, '/iet/dev/enrolment-ms/with-ttl');
    const { commands } = ssmAnswers(found('one'));
    mock.timers.enable({
      apis: ['Date'],
      now: 1_000_000,
    });

    await getParameterValue(SsmParameter.STRIPE_PUBLISHABLE_KEY, 60_000);
    mock.timers.tick(59_999);
    await getParameterValue(SsmParameter.STRIPE_PUBLISHABLE_KEY, 60_000);
    assert.equal(commands.length, 1);

    mock.timers.tick(1);
    await getParameterValue(SsmParameter.STRIPE_PUBLISHABLE_KEY, 60_000);
    assert.equal(commands.length, 2);
  });

  it('fails when the parameter has no value, and asks again the next time', async () => {
    nameInEnv(SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET, '/iet/dev/enrolment-ms/missing');
    const { commands } = ssmAnswers({});

    await assert.rejects(
      getParameterValue(SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET),
      /SSM parameter \/iet\/dev\/enrolment-ms\/missing has no value/
    );
    await assert.rejects(getParameterValue(SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET));
    assert.equal(commands.length, 2);
  });

  it('fails without asking SSM when the lambda has no environment variable for the parameter', async () => {
    const { commands } = ssmAnswers(found('one'));

    await assert.rejects(
      getParameterValue(SsmParameter.STRIPE_SECRET_KEY),
      /Missing environment variable STRIPE_SECRET_KEY_PARAMETER/
    );
    assert.equal(commands.length, 0);
  });
});
