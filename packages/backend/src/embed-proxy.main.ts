import { resolve } from 'path';
import { config as loadDotEnv } from 'dotenv';
import { runStandaloneServer } from './modules/embed/embed-proxy.runtime';

// 与 Nest 后端保持相同的本地配置查找顺序；容器环境变量优先且不会被覆盖。
loadDotEnv({ path: resolve(process.cwd(), '.env'), override: false });
loadDotEnv({ path: resolve(process.cwd(), '../../.env'), override: false });

Promise.resolve(runStandaloneServer()).catch(() => undefined);

