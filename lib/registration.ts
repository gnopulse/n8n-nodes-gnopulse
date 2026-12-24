import { createHash, randomUUID } from 'node:crypto';

import type {
  ICredentialDataDecryptedObject,
  IDataObject,
  IHookFunctions,
  IWebhookFunctions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { apiRequest, apiStatus, credentialScope, toNodeError } from './api';
import {
  parseRollingWindow,
  parseTemplateName,
  parseTemplateParams,
  RollingWindow,
  WINDOWED_TEMPLATES,
} from './rule';
import { seal } from './signature';

// One for the production URL and one for the test URL.
export const MAX_REGISTRATIONS = 2;

const STATUS_HINTS: Record<number, string> = {
  400: 'GnoPulse rejected the template, its parameters or the callback URL.',
  401: 'GnoPulse rejected the API key.',
  402: 'Your plan\'s endpoint, rule or rolling window limit is reached.',
  429: 'Too many requests. Wait a minute and try again.',
};

interface Endpoint {
  id: string;
  url: string;
  description: string;
  enabled: number;
  secret?: string;
}

interface Rule {
  id: string;
  name: string;
  enabled: number;
  template: string;
  template_params: IDataObject;
  window?: RollingWindow | null;
  actions: { kind: string; endpoint_id?: string }[];
}

interface Configuration {
  callback: string;
  template: string;
  params: IDataObject;
  window?: RollingWindow;
  fingerprint: string;
}

export interface Registration {
  callback: string;
  fingerprint: string;
  scope: string;
  // Random name shared by the endpoint and the rule.
  marker: string;
  endpointId?: string;
  ruleId?: string;
  encryptedSecret?: string;
  incomplete?: boolean;
}

type Registrations = Record<string, Registration>;

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function loadRegistrations(context: IHookFunctions | IWebhookFunctions): Registrations {
  const { gnoPulseRegistrations } = context.getWorkflowStaticData('node');
  return { ...(gnoPulseRegistrations as Registrations | undefined) };
}

// n8n persists static data only when a top-level key is assigned.
function saveRegistrations(context: IHookFunctions, registrations: Registrations): void {
  context.getWorkflowStaticData('node').gnoPulseRegistrations = structuredClone(registrations);
}

function callbackUrl(context: IHookFunctions): string {
  const callback = context.getNodeWebhookUrl('default');
  if (typeof callback !== 'string') {
    throw new Error('n8n must provide a public HTTPS callback');
  }
  const { protocol, username, password, hash } = new URL(callback);
  if (protocol !== 'https:' || username || password || hash) {
    throw new Error('Configure n8n with a public HTTPS webhook URL');
  }
  return callback;
}

function readConfiguration(context: IHookFunctions): Configuration {
  const callback = callbackUrl(context);
  const template = parseTemplateName(context.getNodeParameter('template', 'address_activity'));
  const params = parseTemplateParams(context.getNodeParameter('params', '{}'));
  const { windowCount, windowMinutes } = context.getNodeParameter('options', {}) as IDataObject;
  const window = parseRollingWindow(template, windowCount, windowMinutes);
  const fingerprint = sha256(canonicalJson({ callback, template, params, ...(window && { window }) }));
  return { callback, template, params, window, fingerprint };
}

function assertSameCredential(
  registration: Registration,
  credentials: ICredentialDataDecryptedObject,
): void {
  if (registration.scope !== credentialScope(credentials)) {
    throw new Error('Deactivate using the previous network/key before changing the credential');
  }
}

function resourcePath(kind: 'endpoints' | 'rules', id: string): string {
  if (!/^(?:end|rul)_[a-zA-Z0-9]+$/.test(id)) {
    throw new Error('Invalid stored resource id');
  }
  return `/events/${kind}/${id}`;
}

async function deleteResource(
  context: IHookFunctions,
  kind: 'endpoints' | 'rules',
  id: string,
): Promise<void> {
  try {
    await apiRequest(context, 'POST', `${resourcePath(kind, id)}/delete`, {});
  }
  catch (error) {
    if (apiStatus(error) !== 404) {
      throw toNodeError(context.getNode(), error);
    }
  }
}

async function deleteRegistration(
  context: IHookFunctions,
  registration: Registration,
): Promise<void> {
  assertSameCredential(registration, await context.getCredentials('gnoPulseApi'));
  const { marker, endpointId, ruleId, incomplete } = registration;
  if (incomplete && !endpointId) {
    throw new Error(
      `Activation outcome is uncertain. Check your GnoPulse endpoints for ${marker} before resetting this trigger.`,
    );
  }

  if (ruleId) {
    await deleteResource(context, 'rules', ruleId);
  }
  if (!endpointId) {
    return;
  }
  await deleteResource(context, 'endpoints', endpointId);

  // A rule whose creation response was lost has no stored id.
  const { data: rules } = await apiRequest<Rule[]>(context, 'GET', '/events/rules');
  if (!Array.isArray(rules)) {
    throw new Error('Cannot confirm rule cleanup');
  }
  for (const rule of rules) {
    if (rule.name === marker && rule.actions?.some(action => action.endpoint_id === endpointId)) {
      await deleteResource(context, 'rules', rule.id);
    }
  }
}

function matchesConfiguration(
  endpoint: Endpoint,
  rule: Rule,
  configuration: Configuration,
): boolean {
  const { callback, template, params, window } = configuration;
  const sameWindow
    = WINDOWED_TEMPLATES.includes(template)
      || canonicalJson(rule.window ?? null) === canonicalJson(window ?? null);
  return (
    Boolean(endpoint.enabled)
    && Boolean(rule.enabled)
    && endpoint.url === callback
    && rule.template === template
    && canonicalJson(rule.template_params) === canonicalJson(params)
    && sameWindow
    && rule.actions?.length === 1
    && rule.actions[0].kind === 'webhook'
    && rule.actions[0].endpoint_id === endpoint.id
  );
}

export async function registrationExists(context: IHookFunctions): Promise<boolean> {
  const configuration = readConfiguration(context);
  const registration = loadRegistrations(context)[sha256(configuration.callback)];
  if (!registration) {
    return false;
  }
  assertSameCredential(registration, await context.getCredentials('gnoPulseApi'));

  const { endpointId, ruleId, encryptedSecret, fingerprint, incomplete } = registration;
  if (
    incomplete
    || !endpointId
    || !ruleId
    || !encryptedSecret
    || fingerprint !== configuration.fingerprint
  ) {
    return false;
  }

  try {
    const { data: endpoint } = await apiRequest<Endpoint>(
      context,
      'GET',
      resourcePath('endpoints', endpointId),
    );
    const { data: rule } = await apiRequest<Rule>(context, 'GET', resourcePath('rules', ruleId));
    return matchesConfiguration(endpoint, rule, configuration);
  }
  catch (error) {
    if (apiStatus(error) === 404) {
      return false;
    }
    throw toNodeError(context.getNode(), error);
  }
}

// Fills in the ids as they become known, so a failure can be cleaned up.
async function register(
  context: IHookFunctions,
  configuration: Configuration,
  registration: Registration,
  apiKey: string,
): Promise<void> {
  const { data: endpoint } = await apiRequest<Endpoint>(context, 'POST', '/events/endpoints', {
    url: configuration.callback,
    description: registration.marker,
  });
  registration.endpointId = endpoint.id;
  if (!endpoint.secret) {
    throw new Error('Endpoint secret unavailable');
  }
  registration.encryptedSecret = seal(endpoint.secret, apiKey, endpoint.id);

  const { data: rule } = await apiRequest<Rule>(context, 'POST', '/events/rules', {
    name: registration.marker,
    template: configuration.template,
    params: configuration.params,
    ...(configuration.window && { window: configuration.window }),
    actions: [{ kind: 'webhook', endpoint_id: endpoint.id }],
  });
  registration.ruleId = rule.id;
  delete registration.incomplete;
}

async function rollBack(
  context: IHookFunctions,
  registration: Registration,
  status: number,
): Promise<boolean> {
  if (!registration.endpointId && status >= 400 && status < 500) {
    return true;
  }
  try {
    if (!registration.endpointId) {
      const { data: endpoints } = await apiRequest<Endpoint[]>(context, 'GET', '/events/endpoints');
      registration.endpointId = endpoints.find(
        ({ description, url }) =>
          description === registration.marker && url === registration.callback,
      )?.id;
    }
    await deleteRegistration(context, registration);
    return true;
  }
  catch {
    return false;
  }
}

export async function createRegistration(context: IHookFunctions): Promise<boolean> {
  const configuration = readConfiguration(context);
  const credentials = await context.getCredentials('gnoPulseApi');
  const registrations = loadRegistrations(context);
  const slot = sha256(configuration.callback);

  if (registrations[slot]) {
    await deleteRegistration(context, registrations[slot]);
    delete registrations[slot];
    saveRegistrations(context, registrations);
  }
  if (Object.keys(registrations).length >= MAX_REGISTRATIONS) {
    throw new Error(
      'Two callback registrations are already retained. Clean up old callback URLs before adding another.',
    );
  }

  const registration: Registration = {
    callback: configuration.callback,
    fingerprint: configuration.fingerprint,
    scope: credentialScope(credentials),
    marker: `n8n:${randomUUID()}`,
    incomplete: true,
  };
  registrations[slot] = registration;
  saveRegistrations(context, registrations);

  try {
    await register(context, configuration, registration, String(credentials.apiKey));
  }
  catch (error) {
    // n8n discards static data when activation fails, so nothing can be left for later.
    const status = apiStatus(error);
    const rolledBack = await rollBack(context, registration, status);
    if (rolledBack) {
      delete registrations[slot];
    }
    saveRegistrations(context, registrations);
    throw new NodeOperationError(
      context.getNode(),
      activationMessage(status, rolledBack, registration.marker),
    );
  }
  saveRegistrations(context, registrations);
  return true;
}

function activationMessage(status: number, rolledBack: boolean, marker: string): string {
  return [
    'Activation failed.',
    status && `HTTP ${status}.`,
    STATUS_HINTS[status],
    rolledBack
      ? 'Nothing was left behind in GnoPulse.'
      : `Delete the GnoPulse endpoint and rule named ${marker} before trying again.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export async function removeRegistration(context: IHookFunctions): Promise<boolean> {
  const slot = sha256(readConfiguration(context).callback);
  const registrations = loadRegistrations(context);
  if (!registrations[slot]) {
    return true;
  }
  await deleteRegistration(context, registrations[slot]);
  delete registrations[slot];
  saveRegistrations(context, registrations);
  return true;
}
