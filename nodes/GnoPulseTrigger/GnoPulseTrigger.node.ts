import type {
  IDataObject,
  IHookFunctions,
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { toNodeError } from '../../lib/api';
import { DeliveryRejectedError, receiveDelivery, TEST_EVENT_TYPE } from '../../lib/delivery';
import { createRegistration, registrationExists, removeRegistration } from '../../lib/registration';
import { WINDOWED_TEMPLATES } from '../../lib/rule';

export class GnoPulseTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'GnoPulse Trigger',
    name: 'gnoPulseTrigger',
    icon: { light: 'file:../../icons/gnopulse.svg', dark: 'file:../../icons/gnopulse.dark.svg' },
    group: ['trigger'],
    version: 1,
    subtitle: '={{$parameter["template"]}}',
    description: 'Starts the workflow when a GnoPulse rule matches',
    defaults: { name: 'GnoPulse Trigger' },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'gnoPulseApi', required: true }],
    webhooks: [
      { name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'gnopulse' },
    ],
    properties: [
      {
        displayName: 'Template',
        name: 'template',
        type: 'string',
        default: 'address_activity',
        required: true,
        description: 'Name from GET /api/v2/events/templates',
      },
      {
        displayName: 'Template Parameters',
        name: 'params',
        type: 'json',
        default: '{}',
        required: true,
        description: 'Write large raw amounts as strings',
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add option',
        default: {},
        options: [
          {
            displayName: 'Number of Matches',
            name: 'windowCount',
            type: 'number',
            default: 0,
            typeOptions: { minValue: 0, maxValue: 1_000_000, numberPrecision: 0 },
            displayOptions: { hide: { '/template': WINDOWED_TEMPLATES } },
            description: 'Start only after this many matches. Leave at 0 to start on every match. Needs Pro or credits.',
          },
          {
            displayName: 'Within Minutes',
            name: 'windowMinutes',
            type: 'number',
            default: 0,
            typeOptions: { minValue: 0, maxValue: 1440, numberPrecision: 0 },
            displayOptions: { hide: { '/template': WINDOWED_TEMPLATES } },
            description: 'Period to count matches in. The workflow starts at most once per period.',
          },
          {
            displayName: 'Include Test Events',
            name: 'includeTests',
            type: 'boolean',
            default: false,
            description: 'Whether an endpoint test from GnoPulse starts the workflow',
          },
        ],
      },
      {
        displayName:
          'Activating creates an endpoint and a rule in GnoPulse. Deactivating deletes them. Events can arrive more than once: deduplicate by delivery ID.',
        name: 'notice',
        type: 'notice',
        default: '',
      },
    ],
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        return registrationExists(this);
      },
      async create(this: IHookFunctions): Promise<boolean> {
        return createRegistration(this);
      },
      async delete(this: IHookFunctions): Promise<boolean> {
        return removeRegistration(this);
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    try {
      const delivery = await receiveDelivery(this);
      const { includeTests } = this.getNodeParameter('options', {}) as IDataObject;
      if (delivery.event.type === TEST_EVENT_TYPE && !includeTests) {
        return { webhookResponse: 'Test signature verified' };
      }
      return { workflowData: [this.helpers.returnJsonArray(delivery)] };
    }
    catch (error) {
      if (!(error instanceof DeliveryRejectedError)) {
        throw toNodeError(this.getNode(), error);
      }
      this.getResponseObject().status(error.status).send(error.message).end();
      return { noWebhookResponse: true };
    }
  }
}
