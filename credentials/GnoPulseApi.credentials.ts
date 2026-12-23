import type { IAuthenticateGeneric, ICredentialType, INodeProperties } from 'n8n-workflow';

export class GnoPulseApi implements ICredentialType {
  name = 'gnoPulseApi';

  displayName = 'GnoPulse API';

  documentationUrl = 'https://gnopulse.xyz/quickstart';

  properties: INodeProperties[] = [
    {
      displayName: 'Network',
      name: 'network',
      type: 'options',
      default: 'mainnet',
      options: [
        { name: 'Mainnet', value: 'mainnet' },
        { name: 'Onyx Testnet', value: 'onyx' },
      ],
    },
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: { headers: { 'X-API-Key': '={{$credentials.apiKey}}' } },
  };
}
