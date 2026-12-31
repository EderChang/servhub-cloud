import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Socket, createConnection } from 'net';
import { TLSSocket, connect as connectTls } from 'tls';
import nodemailer from 'nodemailer';
import { SettingsService } from '../settings/settings.service';
import { MailSettingsDto, MailServerConfigDto, SendMailDto } from './dto/mail.dto';

const MAIL_SETTINGS_KEY = 'mail.shared';
const ENCRYPTED_PREFIX = 'enc:v1:';

type ProtocolName = 'smtp' | 'imap' | 'pop3';

interface StoredServerConfig extends MailServerConfigDto {
  password?: string;
}

interface StoredMailSettings {
  enabled: boolean;
  fromName: string;
  fromAddress: string;
  smtp: StoredServerConfig;
  imap: StoredServerConfig;
  pop3: StoredServerConfig;
}

interface MailSendInput extends SendMailDto {
  context?: Record<string, unknown>;
}

const DEFAULT_SETTINGS: StoredMailSettings = {
  enabled: false,
  fromName: '',
  fromAddress: '',
  smtp: { host: '', port: 465, secure: true, rejectUnauthorized: true, username: '', password: '' },
  imap: { host: '', port: 993, secure: true, rejectUnauthorized: true, username: '', password: '' },
  pop3: { host: '', port: 995, secure: true, rejectUnauthorized: true, username: '', password: '' },
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly settingsService: SettingsService,
    configService: ConfigService,
  ) {
    const secret = configService.get<string>('MAIL_CONFIG_SECRET')
      || configService.get<string>('JWT_ACCESS_SECRET')
      || 'servhub-local-mail-config';
    this.encryptionKey = createHash('sha256').update(secret).digest();
  }

  async getPublicSettings() {
    const settings = await this.getStoredSettings();
    return {
      ...settings,
      smtp: this.maskServer(settings.smtp),
      imap: this.maskServer(settings.imap),
      pop3: this.maskServer(settings.pop3),
    };
  }

  async updateSettings(dto: MailSettingsDto) {
    const current = await this.getStoredSettings();
    const next: StoredMailSettings = {
      enabled: dto.enabled ?? current.enabled,
      fromName: dto.fromName?.trim() ?? current.fromName,
      fromAddress: dto.fromAddress?.trim() ?? current.fromAddress,
      smtp: this.mergeServer(current.smtp, dto.smtp),
      imap: this.mergeServer(current.imap, dto.imap),
      pop3: this.mergeServer(current.pop3, dto.pop3),
    };
    await this.settingsService.set(MAIL_SETTINGS_KEY, next, 'json');
    return this.getPublicSettings();
  }

  async testConnection(protocol: ProtocolName) {
    const settings = await this.getDecryptedSettings();
    const server = settings[protocol];
    this.assertServerConfigured(protocol, server);
    const startedAt = Date.now();
    if (protocol === 'smtp') {
      const transporter = this.createTransport(settings);
      try {
        await transporter.verify();
      } finally {
        transporter.close();
      }
    } else {
      await this.testIncoming(protocol, server);
    }
    return {
      success: true,
      protocol,
      message: `${protocol.toUpperCase()} 连接及账号验证成功`,
      elapsedMs: Date.now() - startedAt,
    };
  }

  async send(dto: MailSendInput) {
    const settings = await this.getDecryptedSettings();
    if (!settings.enabled) {
      throw new ServiceUnavailableException('共享邮件服务尚未启用');
    }
    this.assertServerConfigured('smtp', settings.smtp);
    const recipients = this.normalizeRecipients(dto.to);
    if (recipients.length === 0) {
      throw new BadRequestException('请填写有效的收件人邮箱');
    }
    const context = dto.context ?? {};
    const subject = this.renderTemplate(dto.subject, context).trim();
    const body = this.renderTemplate(dto.body, context);
    const transporter = this.createTransport(settings);
    try {
      const result = await transporter.sendMail({
        from: {
          name: settings.fromName || settings.fromAddress || settings.smtp.username || '',
          address: settings.fromAddress || settings.smtp.username || '',
        },
        to: recipients,
        cc: this.normalizeRecipients(dto.cc),
        bcc: this.normalizeRecipients(dto.bcc),
        subject,
        text: body,
      });
      this.logger.log(`共享邮箱发送成功 messageId=${result.messageId} to=${recipients.join(',')}`);
      return { sent: true, messageId: result.messageId, accepted: result.accepted, rejected: result.rejected };
    } finally {
      transporter.close();
    }
  }

  renderTemplate(template: string | undefined, context: Record<string, unknown>): string {
    return String(template ?? '').replace(/{{\s*([\w.]+)\s*}}/g, (_match, path: string) => {
      const value = path.split('.').reduce<unknown>((current, key) => {
        if (current && typeof current === 'object') return (current as Record<string, unknown>)[key];
        return undefined;
      }, context);
      if (value === null || value === undefined) return '';
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
  }

  private createTransport(settings: StoredMailSettings) {
    const smtp = settings.smtp;
    return nodemailer.createTransport({
      host: smtp.host,
      port: Number(smtp.port),
      secure: smtp.secure ?? Number(smtp.port) === 465,
      auth: { user: smtp.username, pass: smtp.password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      tls: { rejectUnauthorized: smtp.rejectUnauthorized !== false },
    });
  }

  private async getStoredSettings(): Promise<StoredMailSettings> {
    const saved = await this.settingsService.get<Partial<StoredMailSettings>>(MAIL_SETTINGS_KEY, {});
    return {
      ...DEFAULT_SETTINGS,
      ...(saved && typeof saved === 'object' ? saved : {}),
      smtp: { ...DEFAULT_SETTINGS.smtp, ...(saved?.smtp ?? {}) },
      imap: { ...DEFAULT_SETTINGS.imap, ...(saved?.imap ?? {}) },
      pop3: { ...DEFAULT_SETTINGS.pop3, ...(saved?.pop3 ?? {}) },
    };
  }

  private async getDecryptedSettings(): Promise<StoredMailSettings> {
    const settings = await this.getStoredSettings();
    return {
      ...settings,
      smtp: { ...settings.smtp, password: this.decrypt(settings.smtp.password) },
      imap: { ...settings.imap, password: this.decrypt(settings.imap.password) },
      pop3: { ...settings.pop3, password: this.decrypt(settings.pop3.password) },
    };
  }

  private mergeServer(current: StoredServerConfig, incoming?: MailServerConfigDto): StoredServerConfig {
    if (!incoming) return current;
    const password = incoming.password?.trim()
      ? this.encrypt(incoming.password)
      : current.password;
    return {
      ...current,
      ...incoming,
      host: incoming.host?.trim() ?? current.host,
      username: incoming.username?.trim() ?? current.username,
      password,
    };
  }

  private maskServer(server: StoredServerConfig) {
    return { ...server, password: '', passwordConfigured: Boolean(server.password) };
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decrypt(value?: string): string {
    if (!value) return '';
    if (!value.startsWith(ENCRYPTED_PREFIX)) return value;
    try {
      const [iv, tag, encrypted] = value.slice(ENCRYPTED_PREFIX.length).split(':');
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(iv, 'base64'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new ServiceUnavailableException('邮件密码解密失败，请管理员重新保存密码');
    }
  }

  private normalizeRecipients(input?: string): string[] {
    if (!input) return [];
    return input
      .split(/[;,\n]/)
      .map((value) => value.trim())
      .filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
  }

  private assertServerConfigured(protocol: ProtocolName, server: StoredServerConfig) {
    if (!server.host || !server.port || !server.username || !server.password) {
      throw new BadRequestException(`${protocol.toUpperCase()} 服务器地址、端口、账号和密码必须完整配置`);
    }
  }

  private async testIncoming(protocol: 'imap' | 'pop3', config: StoredServerConfig): Promise<void> {
    const socket = await this.openSocket(config);
    const waitForLine = this.createLineReader(socket);
    const write = (line: string) => socket.write(`${line}\r\n`);
    try {
      if (protocol === 'imap') {
        await waitForLine((line) => /^\*\s+(OK|PREAUTH)/i.test(line), 'IMAP 服务器未返回欢迎信息');
        write(`a001 LOGIN "${this.escapeImap(config.username ?? '')}" "${this.escapeImap(config.password ?? '')}"`);
        const result = await waitForLine((line) => /^a001\s+/i.test(line), 'IMAP 登录超时');
        if (!/^a001\s+OK/i.test(result)) throw new BadRequestException(`IMAP 登录失败：${result}`);
        write('a002 LOGOUT');
      } else {
        const greeting = await waitForLine(() => true, 'POP3 服务器未返回欢迎信息');
        if (!/^\+OK/i.test(greeting)) throw new BadRequestException(`POP3 连接失败：${greeting}`);
        write(`USER ${config.username}`);
        const userResult = await waitForLine(() => true, 'POP3 USER 验证超时');
        if (!/^\+OK/i.test(userResult)) throw new BadRequestException(`POP3 用户验证失败：${userResult}`);
        write(`PASS ${config.password}`);
        const passResult = await waitForLine(() => true, 'POP3 PASS 验证超时');
        if (!/^\+OK/i.test(passResult)) throw new BadRequestException(`POP3 登录失败：${passResult}`);
        write('QUIT');
      }
    } finally {
      socket.end();
      socket.destroy();
    }
  }

  private openSocket(config: StoredServerConfig): Promise<Socket | TLSSocket> {
    return new Promise((resolve, reject) => {
      const options = {
        host: config.host,
        port: Number(config.port),
        rejectUnauthorized: config.rejectUnauthorized !== false,
        servername: config.host,
      };
      const socket = config.secure ? connectTls(options) : createConnection(options);
      const eventName = config.secure ? 'secureConnect' : 'connect';
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new ServiceUnavailableException('连接邮件服务器超时'));
      }, 10000);
      socket.once(eventName, () => {
        clearTimeout(timer);
        socket.setEncoding('utf8');
        resolve(socket);
      });
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(new ServiceUnavailableException(`连接邮件服务器失败：${error.message}`));
      });
    });
  }

  private createLineReader(socket: Socket | TLSSocket) {
    let buffer = '';
    const lines: string[] = [];
    const waiters: Array<{ predicate: (line: string) => boolean; resolve: (line: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }> = [];
    const flush = () => {
      let index = 0;
      while (index < waiters.length) {
        const waiter = waiters[index];
        const lineIndex = lines.findIndex(waiter.predicate);
        if (lineIndex >= 0) {
          const [line] = lines.splice(lineIndex, 1);
          waiters.splice(index, 1);
          clearTimeout(waiter.timer);
          waiter.resolve(line);
        } else {
          index += 1;
        }
      }
    };
    socket.on('data', (chunk: string | Buffer) => {
      buffer += chunk.toString();
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() ?? '';
      lines.push(...parts.filter(Boolean));
      flush();
    });
    socket.on('error', (error) => {
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    });
    return (predicate: (line: string) => boolean, timeoutMessage: string) => new Promise<string>((resolve, reject) => {
      const existing = lines.findIndex(predicate);
      if (existing >= 0) {
        const [line] = lines.splice(existing, 1);
        resolve(line);
        return;
      }
      const timer = setTimeout(() => {
        const index = waiters.findIndex((item) => item.timer === timer);
        if (index >= 0) waiters.splice(index, 1);
        reject(new ServiceUnavailableException(timeoutMessage));
      }, 10000);
      waiters.push({ predicate, resolve, reject, timer });
    });
  }

  private escapeImap(value: string) {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }
}
