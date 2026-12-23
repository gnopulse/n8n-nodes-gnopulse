import type {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { apiRequest } from '../../lib/api';
import { readPath, readQuery } from '../../lib/read';

export class GnoPulse implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'GnoPulse',
    name: 'gnoPulse',
    icon: 'file:gnopulse.svg',
    group: ['transform'],
    version: 1,
    description: 'Read indexed gno.land data',
    defaults: { name: 'GnoPulse' },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'gnoPulseApi', required: true }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'transactions',
        noDataExpression: true,
        options: [
          { name: 'Get Blocks', value: 'blocks', action: 'Get blocks' },
          { name: 'Get Pools', value: 'pools', action: 'Get pools' },
          { name: 'Get Token Holders', value: 'tokenHolders', action: 'Get token holders' },
          { name: 'Get Transaction', value: 'transaction', action: 'Get transaction' },
          { name: 'Get Transactions', value: 'transactions', action: 'Get transactions' },
          {
            name: 'Get Wallet Transfers',
            value: 'walletTransfers',
            action: 'Get wallet transfers',
          },
        ],
      },
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'string',
        default: '',
        description: 'Address, token path or transaction hash for the selected operation',
      },
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        default: 50,
        typeOptions: { minValue: 1, maxValue: 100 },
      },
      {
        displayName: 'Cursor',
        name: 'cursor',
        type: 'string',
        default: '',
        description: 'The next_cursor of the previous page. Leave empty for the first page.',
      },
      {
        displayName: 'Offset',
        name: 'offset',
        type: 'number',
        default: 0,
        typeOptions: { minValue: 0, maxValue: 100_000 },
        description: 'For pools and token holders only',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const results: INodeExecutionData[] = [];
    for (let i = 0; i < this.getInputData().length; i++) {
      const operation = String(this.getNodeParameter('operation', i));
      const resource = String(this.getNodeParameter('resource', i, ''));
      const query = readQuery(operation, {
        limit: Number(this.getNodeParameter('limit', i, 50)),
        offset: Number(this.getNodeParameter('offset', i, 0)),
        cursor: String(this.getNodeParameter('cursor', i, '')),
      });
      const response = await apiRequest<IDataObject>(
        this,
        'GET',
        readPath(operation, resource),
        undefined,
        query,
      );
      results.push({ json: { ...response }, pairedItem: { item: i } });
    }
    return [results];
  }
}
