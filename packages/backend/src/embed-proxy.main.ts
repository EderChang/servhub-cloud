import { createServer, IncomingMessage, ServerResponse } from 'http';
import { resolve } from 'path';
import { config as loadDotEnv } from 'dotenv';
import { runStandaloneServer } from './modules/embed/embed-proxy.runtime';

// 与 Nest 后端保持相同的本地配置查找顺序；容器环境变量优先且不会被覆盖。
loadDotEnv({ path: resolve(process.cwd(), '.env'), override: false });
loadDotEnv({ path: resolve(process.cwd(), '../../.env'), override: false });

void runStandaloneServer();

// 显式引用 createServer / IncomingMessage / ServerResponse 避免未使用 import 告警
void createServer; void IncomingMessage; void ServerResponse;
