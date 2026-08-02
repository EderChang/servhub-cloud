export interface TrustedLicenseConfigPublicKey {
  id: string;
  publicKeyPem: string;
}

/**
 * 生产授权配置签名公钥。
 *
 * 私钥不得进入源码、服务器或 Docker 镜像。轮换签名密钥时，先把新公钥
 * 加入此列表并发布新版本，待所有实例升级后再停止使用旧私钥。
 */
export const TRUSTED_LICENSE_CONFIG_PUBLIC_KEYS: TrustedLicenseConfigPublicKey[] = [
  {
    id: 'sha256:6393bb00d263c985a5ec65ca9aa535056d5e7bc87dcb470a31287a75cb1f32e0',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEATZ8D34J+mv8QctbxVIaOf7NROpVqTidc1syDpRWkMy4=
-----END PUBLIC KEY-----
`,
  },
];
