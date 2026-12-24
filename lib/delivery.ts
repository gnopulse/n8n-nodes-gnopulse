import type { IDataObject, IWebhookFunctions } from 'n8n-workflow';

import { credentialScope } from './api';
import { loadRegistrations, MAX_REGISTRATIONS, Registration } from './registration';
import { MAX_BODY_BYTES, unseal, verify } from './signature';

export const TEST_EVENT_TYPE = 'engine.test';

export interface Delivery extends IDataObject {
  event: { id: string; type: string };
  rule: { id: string };
  delivery: { id: string; attempt: number };
}

export class DeliveryRejectedError extends Error {
  constructor(public readonly status: 401 | 503) {
    super(status === 401 ? 'Unauthorized' : 'Webhook unavailable');
    this.name = 'DeliveryRejectedError';
  }
}

async function readRawBody(context: IWebhookFunctions): Promise<Buffer> {
  const request = context.getRequestObject();
  if (!request.rawBody && typeof request.readRawBody === 'function') {
    const isRead = await request.readRawBody().then(() => true, () => false);
    if (!isRead) {
      throw new DeliveryRejectedError(503);
    }
  }
  if (!Buffer.isBuffer(request.rawBody) || request.rawBody.length > MAX_BODY_BYTES) {
    throw new DeliveryRejectedError(401);
  }
  return request.rawBody;
}

async function findRegistration(
  context: IWebhookFunctions,
  rawBody: Buffer,
): Promise<Registration> {
  const headers = context.getHeaderData();
  const credentials = await context.getCredentials('gnoPulseApi');
  const registrations = Object.values(loadRegistrations(context));
  if (registrations.length > MAX_REGISTRATIONS) {
    throw new DeliveryRejectedError(503);
  }

  const scope = credentialScope(credentials);
  let secretUnavailable = false;
  for (const registration of registrations) {
    const { endpointId, ruleId, encryptedSecret, incomplete } = registration;
    if (incomplete || registration.scope !== scope || !endpointId || !ruleId || !encryptedSecret) {
      continue;
    }
    try {
      const secret = unseal(encryptedSecret, String(credentials.apiKey), endpointId);
      const timestamp = headers['x-gnopulse-timestamp'];
      if (verify(secret, timestamp, headers['x-gnopulse-signature'], rawBody)) {
        return registration;
      }
    }
    catch {
      secretUnavailable = true;
    }
  }
  throw new DeliveryRejectedError(secretUnavailable ? 503 : 401);
}

function parseBody(rawBody: Buffer): Partial<Delivery> | null {
  try {
    return JSON.parse(rawBody.toString('utf8'));
  }
  catch {
    return null;
  }
}

function isDelivery(body: Partial<Delivery> | null): body is Delivery {
  return (
    typeof body?.event?.id === 'string'
    && typeof body.event.type === 'string'
    && Boolean(body.rule)
    && typeof body.delivery?.id === 'string'
    && /^[1-9][0-9]{0,18}$/.test(body.delivery.id)
    && Number.isSafeInteger(body.delivery.attempt)
    && body.delivery.attempt >= 1
  );
}

// The signature covers the body only, so the headers have to agree with it.
function matchesHeaders({ event, delivery }: Delivery, headers: IDataObject): boolean {
  return (
    headers['x-gnopulse-event-id'] === event.id
    && headers['x-gnopulse-event-type'] === event.type
    && headers['x-gnopulse-delivery'] === delivery.id
    && headers['x-gnopulse-attempt'] === String(delivery.attempt)
  );
}

export async function receiveDelivery(context: IWebhookFunctions): Promise<Delivery> {
  const rawBody = await readRawBody(context);
  const registration = await findRegistration(context, rawBody);
  const body = parseBody(rawBody);
  if (!isDelivery(body) || !matchesHeaders(body, context.getHeaderData() as IDataObject)) {
    throw new DeliveryRejectedError(401);
  }

  const expectedRuleId = body.event.type === TEST_EVENT_TYPE
    ? `test_${registration.endpointId}`
    : registration.ruleId;
  if (body.rule.id !== expectedRuleId) {
    throw new DeliveryRejectedError(401);
  }
  return body;
}
