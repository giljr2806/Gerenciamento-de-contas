import type { Contract } from '../src/types/buddha.js';

/** Janela do alerta: avisa quando faltarem 60 dias (ou menos) para o fim da vigência. */
export const ALERT_WINDOW_DAYS = 60;

const ALERT_STATUSES = ['Ativo', 'A completar', 'Em negociação'];

/** Data de hoje (AAAA-MM-DD) no fuso de Brasília — o servidor roda em UTC. */
export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function isoToUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

export function daysBetweenISO(fromISO: string, toISO: string): number {
  return Math.round((isoToUtcMs(toISO) - isoToUtcMs(fromISO)) / 86_400_000);
}

export interface DueContract {
  contract: Contract;
  daysLeft: number;
}

/**
 * Contratos (não propostas) vigentes cujo fim está a 0–60 dias e que ainda não foram
 * avisados para ESTA data de fim (alerta60Fim). Se a data de fim mudar, volta a ser elegível.
 */
export function findDueContracts(contracts: Contract[], todayISO: string): DueContract[] {
  const due: DueContract[] = [];
  for (const c of contracts) {
    if (c.tipo === 'proposta') continue;
    if (!ALERT_STATUSES.includes(c.status)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.fim || '')) continue;
    if (c.alerta60Fim === c.fim) continue;
    const daysLeft = daysBetweenISO(todayISO, c.fim);
    if (daysLeft < 0 || daysLeft > ALERT_WINDOW_DAYS) continue;
    due.push({ contract: c, daysLeft });
  }
  return due.sort((a, b) => a.daysLeft - b.daysLeft);
}

const esc = (s: string) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const brDate = (iso: string) => iso.split('-').reverse().join('/');

export function buildAlertEmail(items: DueContract[], appUrl: string, isTest = false) {
  const n = items.length;
  const subject = `${isTest ? '[TESTE] ' : ''}${n} contrato(s) vencem em até ${ALERT_WINDOW_DAYS} dias · Buddha Spa DHO`;

  const rowsHtml = items
    .map(
      ({ contract: c, daysLeft }) => `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb"><strong>${esc(c.fornecedor)}</strong><br><span style="color:#6b7280">${esc(c.objeto)}</span></td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb">${esc(c.empresa)}<br><span style="color:#6b7280">${esc(c.departamento)}</span></td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;white-space:nowrap">${esc(brDate(c.fim))}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;white-space:nowrap;color:${daysLeft <= 15 ? '#b91c1c' : '#b45309'}"><strong>${daysLeft} dia(s)</strong></td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:14px">
  <h2 style="margin:0 0 8px">Contratos próximos do vencimento</h2>
  <p style="margin:0 0 16px">${isTest ? 'Este é um e-mail de teste. ' : ''}Os contratos abaixo terminam em até ${ALERT_WINDOW_DAYS} dias.</p>
  <table style="border-collapse:collapse;width:100%;max-width:720px">
    <thead><tr style="background:#f3f4f6;text-align:left">
      <th style="padding:8px">Fornecedor / Objeto</th><th style="padding:8px">Empresa / Depto</th>
      <th style="padding:8px">Fim</th><th style="padding:8px">Faltam</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <p style="margin:16px 0"><a href="${esc(appUrl)}" style="color:#1d4ed8">Abrir o sistema</a></p>
  <p style="color:#6b7280;font-size:12px">Aviso automático do sistema Buddha Spa DHO – Orçamentos &amp; Contratos.</p>
  </body></html>`;

  const text =
    `Contratos que terminam em até ${ALERT_WINDOW_DAYS} dias:\n\n` +
    items
      .map(
        ({ contract: c, daysLeft }) =>
          `- ${c.fornecedor} (${c.objeto}) · ${c.empresa} · fim ${brDate(c.fim)} · faltam ${daysLeft} dia(s)`
      )
      .join('\n') +
    `\n\nAbrir o sistema: ${appUrl}\n`;

  return { subject, html, text };
}

export interface SendResult {
  to: string;
  ok: boolean;
  error?: string;
}

/** Envia 1 e-mail por destinatário (ninguém vê os endereços dos outros) via Resend. */
export async function sendEmails(
  recipients: string[],
  message: { subject: string; html: string; text: string }
): Promise<SendResult[]> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    throw new Error('Envio de e-mail não configurado (defina RESEND_API_KEY e EMAIL_FROM).');
  }

  const results: SendResult[] = [];
  for (const to of recipients) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject: message.subject, html: message.html, text: message.text }),
      });
      if (res.ok) {
        results.push({ to, ok: true });
      } else {
        const body = (await res.text()).slice(0, 300);
        results.push({ to, ok: false, error: `HTTP ${res.status}: ${body}` });
      }
    } catch (err) {
      results.push({ to, ok: false, error: (err as Error).message });
    }
  }
  return results;
}
