import "server-only";
import type { ChannelAdapter } from "@/lib/chat/adapter";
import { ChannelApiError } from "@/lib/chat/errors";
import { avitoMessageKey } from "./messages";

export const avitoNotConnected = "Авито не подключено. Отправка ответов станет доступна после настройки API.";

export type AvitoTextTransport = {
  sendText(accountId: string, threadId: string, text: string): Promise<string>;
};

/** В рабочей CRM транспорт будет передан после подключения API аккаунта. */
export function createAvitoAdapter(transport?: AvitoTextTransport): ChannelAdapter {
  return {
    channel: "avito",
    botTitle: "Авито",
    isEnabled: () => Boolean(transport),
    // Входные данные Авито поступают в saveAvitoMessage после проверки источника на стороне транспорта.
    parse: () => null,
    updateType: () => "avito",
    async send({ avitoThread }, message) {
      if (!transport) throw new ChannelApiError("config", avitoNotConnected);
      if (!avitoThread) throw new ChannelApiError("config", "Не найден идентификатор диалога Авито.");
      const { accountId, threadId } = avitoThread;
      const id = await transport.sendText(accountId, threadId, message.text);
      return { externalMessageId: id, messageKey: avitoMessageKey(accountId, threadId, id) };
    },
    acknowledgeCallback: async () => {},
  };
}

export const avitoAdapter = createAvitoAdapter();
