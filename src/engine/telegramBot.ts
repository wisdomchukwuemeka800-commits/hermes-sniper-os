import { sendTelegramMessage } from './telegramAlerts.js';

/**
 * Minimal Telegram command poller (no webhook needed).
 * Handles the `/stats` command from the configured chat and answers the
 * "Ignore" inline button callback. All errors are silent: polling is best-effort.
 */

interface TgUser {
  id?: number;
}

interface TgChat {
  id?: number | string;
}

interface TgMessage {
  chat?: TgChat;
  from?: TgUser;
  text?: string;
}

interface TgCallbackQuery {
  id: string;
  data?: string;
  from?: TgUser;
  message?: { chat?: TgChat };
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export interface TelegramCommandHandlers {
  /** Build the text reply for /stats. */
  stats: () => string;
  /** Called when a user taps the Ignore inline button. */
  onIgnore?: (data: string) => void;
}

export class TelegramCommandPoller {
  private offset = 0;
  private busy = false;

  async poll(token: string | undefined, chatId: string | undefined, handlers: TelegramCommandHandlers): Promise<void> {
    if (!token || !chatId || this.busy) return;
    this.busy = true;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      let updates: TgUpdate[] = [];
      try {
        const params = new URLSearchParams({
          timeout: '0',
          offset: String(this.offset),
          allowed_updates: JSON.stringify(['message', 'callback_query']),
        });
        const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = (await res.json()) as { ok?: boolean; result?: TgUpdate[] };
        updates = Array.isArray(json.result) ? json.result : [];
      } finally {
        clearTimeout(timer);
      }

      for (const update of updates) {
        this.offset = Math.max(this.offset, update.update_id + 1);

        const msg = update.message;
        if (msg?.chat?.id != null && String(msg.chat.id) === String(chatId)) {
          const text = (msg.text ?? '').trim();
          if (/^\/stats(@\w+)?(\s|$)/i.test(text)) {
            await sendTelegramMessage(token, chatId, handlers.stats());
          }
        }

        const cq = update.callback_query;
        const cqChatId = cq?.message?.chat?.id;
        if (cq?.data?.startsWith('ignore:') && (cqChatId == null || String(cqChatId) === String(chatId))) {
          handlers.onIgnore?.(cq.data);
          try {
            await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ callback_query_id: cq.id, text: 'Alert ignored' }),
            });
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* network or timeout — try again on the next poll */
    } finally {
      this.busy = false;
    }
  }
}
