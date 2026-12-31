import nodemailer, { type Transporter } from 'nodemailer';

export class EmailService {
  private transporter: Transporter | null = null;
  private enabled: boolean = false;

  constructor() {
    const host = process.env.SMTP_HOST;
    const port = parseInt(process.env.SMTP_PORT || '587');
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
      this.enabled = true;
      console.log(`[Email] Service initialized: ${host}:${port}`);
    } else {
      console.log('[Email] Service disabled - SMTP not configured');
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Generic send used for one-time codes. Returns false when SMTP is off or fails. */
  async sendMail(to: string, subject: string, text: string, html: string): Promise<boolean> {
    if (!this.enabled) {
      console.log(`[Email] SMTP not configured — could not send "${subject.replace(/\d{6}/, '******')}" to ${to}`);
      return false;
    }
    try {
      await this.transporter!.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text, html });
      return true;
    } catch (error) {
      console.error('[Email] Failed:', error);
      return false;
    }
  }

  async sendApiKeyEmail(to: string, apiKey: string, userName?: string): Promise<boolean> {
    if (!this.enabled) {
      console.log(`[Email] Would send API key to ${to}`);
      return false;
    }

    const displayName = userName || to.split('@')[0];
    const subject = 'Your RizoticLLM API Key';
    const text = `Hi ${displayName},\n\nYour API key: ${apiKey}\n\nUse it as: Authorization: Bearer ${apiKey}\n\nRizoticLLM Team`;
    const html = `<h1>Welcome</h1><p>Your API key: <code>${apiKey}</code></p>`;

    try {
      await this.transporter!.sendMail({ from: process.env.SMTP_FROM, to, subject, text, html });
      return true;
    } catch (error) {
      console.error('[Email] Failed:', error);
      return false;
    }
  }

  async sendKeyRegeneratedEmail(to: string, apiKey: string, userName?: string): Promise<boolean> {
    if (!this.enabled) {
      console.log(`[Email] Would send regenerated API key to ${to}`);
      return false;
    }

    const displayName = userName || to.split('@')[0];
    const subject = 'Your RizoticLLM API Key Has Been Regenerated';
    const text = `Hi ${displayName},\n\nYour API key has been regenerated: ${apiKey}\n\nYour old key is now invalid.\n\nRizoticLLM Team`;
    const html = `<h1>API Key Regenerated</h1><p>Your new API key: <code>${apiKey}</code></p><p>Your old key is now invalid.</p>`;

    try {
      await this.transporter!.sendMail({ from: process.env.SMTP_FROM, to, subject, text, html });
      return true;
    } catch (error) {
      console.error('[Email] Failed:', error);
      return false;
    }
  }
}

export const emailService = new EmailService();