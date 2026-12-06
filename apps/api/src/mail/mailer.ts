import nodemailer from 'nodemailer';
import type { Config } from '../config.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends email. Messages must hold no PHI: invites carry a link only. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** SMTP from SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465), or null when not set up. */
export function createMailer(config: Config): Mailer | null {
  if (!config.mail.smtpUrl) return null;
  // Transport logging stays off (the default): message bodies hold invite links.
  const transport = nodemailer.createTransport(config.mail.smtpUrl);
  return {
    async send(m) {
      await transport.sendMail({ from: config.mail.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
    },
  };
}
