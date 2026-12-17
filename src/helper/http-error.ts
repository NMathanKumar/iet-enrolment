/**
 * The reasons a client can tell apart. An error has a code when the client must do something about it and not only
 * show the message: the message is for people and its words can change
 */
export const ErrorCode = {
  PURCHASE_LIMIT_REACHED: 'PURCHASE_LIMIT_REACHED',
  /** PRD 2.2: the IP address belongs to a VPN, a proxy, Tor or a data center, or it is a bot */
  VPN_OR_PROXY_DETECTED: 'VPN_OR_PROXY_DETECTED',
  /** PRD 2.2: the test is not sold in the country of the IP address */
  COUNTRY_NOT_AVAILABLE: 'COUNTRY_NOT_AVAILABLE',
  /** The purchase check could not run (IPQS or SSM did not answer): the client can tell it from a 503 of the gateway */
  ELIGIBILITY_CHECK_UNAVAILABLE: 'ELIGIBILITY_CHECK_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** What the body of an error has next to `message`: the code of the reason and the values that belong to it */
export interface ErrorDetails {
  code: ErrorCode;
  [field: string]: unknown;
}

/** Small stand-in for http-errors: throw NotFound('...') → 404 (httpErrorHandler reads statusCode) */
export class HttpError extends Error {
  readonly statusCode: number;
  /** Most errors have none: their body is only {"message": "..."} */
  readonly details?: ErrorDetails;
  /** The http-error-handler of middy shows the message of a 5xx error only when this is true. Set by ServiceUnavailable */
  expose?: boolean;

  constructor(statusCode: number, message: string, details?: ErrorDetails) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * 400: what is wrong with the request, one message per problem. The client gets them as a list,
 * {"errors": ["guardian.email: Invalid email address", "Unrecognized key: \"sub\""]}, so it can show each one
 */
export class ValidationError extends HttpError {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(400, errors.join('; '));
    this.name = 'ValidationError';
    this.errors = errors;
  }
}

export const BadRequest = (...errors: string[]): ValidationError => new ValidationError(errors);
export const NotFound = (message: string): HttpError => new HttpError(404, message);
export const Conflict = (message: string, details?: ErrorDetails): HttpError => new HttpError(409, message, details);

/**
 * 503: a service that the request needs does not answer. middy hides the message of a 5xx error, so this one is
 * exposed: it is written for the test taker and has no detail of the failure
 */
export const ServiceUnavailable = (message: string, details?: ErrorDetails): HttpError => {
  const error = new HttpError(503, message, details);
  error.expose = true;
  return error;
};
