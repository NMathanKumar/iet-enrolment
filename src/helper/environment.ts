import { Stage } from '@idp-education/iet-cdk/contracts';

export { Stage };

/** STAGE is set on every lambda by AppFunction of iet-cdk */
export function getStage(): Stage {
  return getEnv('STAGE') as Stage;
}

export function getEnv(name: string, required?: true): string;
export function getEnv(name: string, required: false): string | undefined;
export function getEnv(name: string, required = true): string | undefined {
  const value: string | undefined = process.env[name];

  if (required && value === undefined) {
    throw new Error(`Missing environment variable ${name}`);
  }

  return value;
}
