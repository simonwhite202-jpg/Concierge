// Thin WhatsApp Business Cloud API client (Meta Graph API). Only the calls we need.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Config } from '../config.js';

export interface WaButton {
  id: string;
  title: string; // max 20 chars (Meta limit)
}

export interface WhatsAppClient {
  sendTemplate(to: string, params: string[]): Promise<string>;
  sendText(to: string, text: string): Promise<string>;
  sendButtons(to: string, text: string, buttons: WaButton[]): Promise<string>;
}

/** Template parameters may not contain newlines, tabs or 4+ consecutive spaces. */
export const templateSafe = (s: string, max = 900) => s.replace(/[\n\r\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, max);

export function createWhatsAppClient(c: Config['whatsapp']): WhatsAppClient {
  const url = `https://graph.facebook.com/${c.apiVersion}/${c.phoneNumberId}/messages`;
  async function send(body: Record<string, unknown>): Promise<string> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...body }),
      signal: AbortSignal.timeout(15_000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`whatsapp ${res.status}: ${JSON.stringify(data?.error ?? data).slice(0, 300)}`);
    return data.messages?.[0]?.id as string;
  }
  return {
    sendTemplate: (to, params) =>
      send({
        to,
        type: 'template',
        template: {
          name: c.templateName,
          language: { code: c.templateLang },
          components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: templateSafe(p) })) }],
        },
      }),
    sendText: (to, text) => send({ to, type: 'text', text: { body: text.slice(0, 4000), preview_url: false } }),
    sendButtons: (to, text, buttons) =>
      send({
        to,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: text.slice(0, 1024) },
          action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        },
      }),
  };
}

/** Meta signs webhook bodies with the app secret: X-Hub-Signature-256: sha256=<hex>. */
export function verifySignature(appSecret: string, rawBody: string, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const want = Buffer.from(createHmac('sha256', appSecret).update(rawBody).digest('hex'));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}
