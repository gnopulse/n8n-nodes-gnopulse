import type {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { apiRequest, toNodeError } from '../../lib/api';
import { readPath, readQuery } from '../../lib/read';

export class GnoPulse implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'GnoPulse',
    name: 'gnoPulse',
    icon: { light: 'file:../../icons/gnopulse.svg', dark: 'file:../../icons/gnopulse.dark.svg' },
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: 'Read indexed gno.land data',
    defaults: { name: 'GnoPulse' },
    usableAsTool: true,
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'gnoPulseApi', required: true }],
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        default: 'transaction',
        noDataExpression: true,
        options: [
          { name: 'Block', value: 'block' },
          { name: 'Pool', value: 'pool' },
          { name: 'Token', value: 'token' },
          { name: 'Transaction', value: 'transaction' },
          { name: 'Wallet', value: 'wallet' },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'getAll',
        noDataExpression: true,
        displayOptions: { show: { resource: ['block'] } },
        options: [
          {
            name: 'Get Many',
            value: 'getAll',
            description: 'Get the latest blocks',
            action: 'Get many blocks',
          },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'getAll',
        noDataExpression: true,
        displayOptions: { show: { resource: ['pool'] } },
        options: [
          {
            name: 'Get Many',
            value: 'getAll',
            description: 'Get liquidity pools',
            action: 'Get many pools',
          },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'getHolders',
        noDataExpression: true,
        displayOptions: { show: { resource: ['token'] } },
        options: [
          {
            name: 'Get Holders',
            value: 'getHolders',
            description: 'Get the largest holders of a token',
            action: 'Get the holders of a token',
          },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'getAll',
        noDataExpression: true,
        displayOptions: { show: { resource: ['transaction'] } },
        options: [
          {
            name: 'Get',
            value: 'get',
            description: 'Get one transaction by its hash',
            action: 'Get a transaction',
          },
          {
            name: 'Get Many',
            value: 'getAll',
            description: 'Get the latest transactions',
            action: 'Get many transactions',
          },
        ],
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'getTransfers',
        noDataExpression: true,
        displayOptions: { show: { resource: ['wallet'] } },
        options: [
          {
            name: 'Get Transfers',
            value: 'getTransfers',
            description: 'Get the latest transfers of a wallet',
            action: 'Get the transfers of a wallet',
          },
        ],
      },
      {
        displayName: 'Token Path',
        name: 'path',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'e.g. gno.land/r/gnoswap/gns.GNS',
        displayOptions: { show: { resource: ['token'] } },
      },
      {
        displayName: 'Transaction Hash',
        name: 'transactionHash',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { resource: ['transaction'], operation: ['get'] } },
      },
      {
        displayName: 'Address',
        name: 'address',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'e.g. g1...',
        displayOptions: { show: { resource: ['wallet'] } },
      },
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        default: 50,
        typeOptions: { minValue: 1, maxValue: 100 },
        displayOptions: { hide: { operation: ['get'] } },
        description: 'Max number of results to return',
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add option',
        default: {},
        displayOptions: { hide: { operation: ['get'] } },
        options: [
          {
            displayName: 'Cursor',
            name: 'cursor',
            type: 'string',
            default: '',
            displayOptions: { hide: { '/resource': ['pool', 'token'] } },
            description: 'The next_cursor of the previous page. Leave empty for the first page.',
          },
          {
            displayName: 'Offset',
            name: 'offset',
            type: 'number',
            default: 0,
            typeOptions: { minValue: 0, maxValue: 100_000 },
            displayOptions: { show: { '/resource': ['pool', 'token'] } },
            description: 'Number of results to skip',
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const results: INodeExecutionData[] = [];
    for (let i = 0; i < this.getInputData().length; i++) {
      try {
        const read = `${this.getNodeParameter('resource', i)}:${this.getNodeParameter('operation', i)}`;
        const { cursor = '', offset = 0 } = this.getNodeParameter('options', i, {}) as IDataObject;
        const query = readQuery(read, {
          limit: Number(this.getNodeParameter('limit', i, 50)),
          offset: Number(offset),
          cursor: String(cursor),
        });
        const path = readPath(read, name => String(this.getNodeParameter(name, i, '')));
        const response = await apiRequest<IDataObject>(this, 'GET', path, undefined, query);
        results.push({ json: { ...response }, pairedItem: { item: i } });
      }
      catch (error) {
        if (!this.continueOnFail()) {
          throw toNodeError(this.getNode(), error, i);
        }
        results.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
      }
    }
    return [results];
  }
}
