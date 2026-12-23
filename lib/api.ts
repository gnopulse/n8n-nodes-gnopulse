import { createHash } from 'node:crypto';

import type {
  ICredentialDataDecryptedObject,
  IDataObject,
  IExecuteFunctions,
  IHookFunctions,
  IHttpRequestMethods,
  IWebhookFunctions,
} from 'n8n-workflow';

const ORIGIN = 'https://gnopulse.xyz';
const REQUEST_TIMEOUT_MS = 15_000;

export type RequestContext = IHookFunctions | IWebhookFunctions | IExecuteFunctions;

export interface ApiResponse<T> {
  data: T;
  meta?: IDataObject;
}

export class ApiError extends Error {
  constructor(public readonly status: number) {
    super(`GnoPulse API request failed (HTTP ${status})`);
    this.name = 'ApiError';
  }
}

export function baseUrl(credentials: ICredentialDataDecryptedObject): string {
  switch (credentials.network) {
    case 'mainnet':
      return ORIGIN;
    case 'onyx':
      return `${ORIGIN}/onyx`;
    default:
      throw new Error('Select Mainnet or Onyx');
  }
}

// Identifies the owner of a registration without storing the key.
export function credentialScope(credentials: ICredentialDataDecryptedObject): string {
  if (typeof credentials.apiKey !== 'string' || !credentials.apiKey) {
    throw new Error('GnoPulse API key required');
  }
  return createHash('sha256')
    .update(`${baseUrl(credentials)}\0${credentials.apiKey}`)
    .digest('hex');
}

function statusOf(error: unknown): number {
  const { statusCode, httpCode, response } = error as {
    statusCode?: number;
    httpCode?: string;
    response?: { statusCode?: number; status?: number };
  };
  return Number(statusCode || httpCode || response?.statusCode || response?.status || 0);
}

export async function apiRequest<T>(
  context: RequestContext,
  method: IHttpRequestMethods,
  path: string,
  body?: IDataObject,
  qs?: IDataObject,
): Promise<ApiResponse<T>> {
  if (!path.startsWith('/') || path.includes('..') || /[?#\\]/.test(path)) {
    throw new Error('Invalid API resource');
  }
  const credentials = await context.getCredentials('gnoPulseApi');
  const url = `${baseUrl(credentials)}/api/v2${path}`;

  let response;
  try {
    response = await context.helpers.httpRequestWithAuthentication.call(context, 'gnoPulseApi', {
      method,
      url,
      qs,
      body,
      json: true,
      timeout: REQUEST_TIMEOUT_MS,
      disableFollowRedirect: true,
    });
  }
  catch (error) {
    // The original error holds the request headers, and with them the key.
    throw new ApiError(statusOf(error));
  }

  if (
    !response
    || typeof response !== 'object'
    || Array.isArray(response)
    || response.error
    || !('data' in response)
  ) {
    throw new ApiError(502);
  }
  return response;
}
