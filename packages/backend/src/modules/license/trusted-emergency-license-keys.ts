export interface TrustedEmergencyLicensePublicKey {
  id: string;
  publicKeyPem: string;
}

/**
 * 应急离线授权签名公钥。私钥必须离线保管，不得进入源码、服务器或镜像。
 */
export const TRUSTED_EMERGENCY_LICENSE_PUBLIC_KEYS: TrustedEmergencyLicensePublicKey[] = [
  {
    id: 'sha256:6d9b6a694ff1d01fd0cb1a6ab031932bd2cd915cf37cbd138b7b3c5d5c30d038',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAl3OalLGb2YbSM1VvXx+44aFmUJg5VXKqwgidHS+yiyQ=
-----END PUBLIC KEY-----
`,
  },
];
