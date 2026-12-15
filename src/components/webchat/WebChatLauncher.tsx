import { MessageCircle } from "lucide-react";

export function WebChatLauncher({ onOpen, visible, unread = 0 }: {
  onOpen: () => void;
  visible: boolean;
  unread?: number;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={unread ? `Онлайн-консультант, новых сообщений: ${unread}` : "Открыть онлайн-чат с консультантом"}
      className={`fixed right-4 bottom-4 z-30 inline-flex h-14 items-center gap-2 rounded-full bg-dark pr-5 pl-4 text-[0.9375rem] font-medium text-white shadow-[0_12px_32px_-12px_rgba(38,55,70,0.6)] transition-[opacity,transform,background-color] duration-300 ease-out hover:bg-dark-800 sm:right-5 sm:bottom-5 ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none invisible translate-y-3 opacity-0"
      }`}
      data-testid="webchat-launcher"
    >
      <MessageCircle aria-hidden="true" className="h-5 w-5" />
      <span className="hidden sm:inline">Онлайн-консультант</span>
      {unread > 0 ? (
        <span className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-bronze px-1 text-[0.75rem] font-semibold text-dark" data-testid="webchat-unread">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </button>
  );
}
