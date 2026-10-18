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
    id: 'sha256:cb6c1fd9f57973ca61e9340a6d1a96eabb15b8fc8621f7dbab6948fc7e25f0b1',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAF5glkDuRW6OC9qZe0+ki4y49zwx5t4RAhWlFo5mj2AQ=
-----END PUBLIC KEY-----
`,
  },
  {
    id: 'sha256:6393bb00d263c985a5ec65ca9aa535056d5e7bc87dcb470a31287a75cb1f32e0',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEATZ8D34J+mv8QctbxVIaOf7NROpVqTidc1syDpRWkMy4=
-----END PUBLIC KEY-----
`,
  },
  {
    // 2026-10 密钥轮换：授权服务迁移至 206.187.210.115 后启用的新签名密钥。
    // 旧密钥保留，直至所有存量实例升级到包含本密钥的版本后再停用。
    id: 'sha256:c93d0f8bdc8623ae44aba0272bb4809f11c28b9d968968727762a865869fd54b',
    publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAkaz/xn/lEaDdLMnkpJuaOlv3VTp6OjEkwk11/ONWZBA=
-----END PUBLIC KEY-----
`,
  },
];
