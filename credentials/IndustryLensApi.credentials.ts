import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class IndustryLensApi implements ICredentialType {
	name = 'industryLensApi';

	displayName = 'IndustryLens API';

	documentationUrl = 'https://industry-lens.com/developers';

	icon = 'file:industrylens.svg' as const;

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Mint or revoke keys at connect.industry-lens.com/keys. Sent as "Authorization: Bearer <key>" on every API call.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.industry-lens.com/v1',
			url: '/tools',
			method: 'GET',
		},
	};
}
