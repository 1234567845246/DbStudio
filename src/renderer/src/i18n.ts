import { createI18n } from 'vue-i18n';
import {
  arMessages,
  enMessages,
  jaMessages,
  koMessages,
} from './composables/useLocale';

const jsonParametersKey = '位置参数: ["value", 42]\n具名参数: {":id": 42, "@active": true}';
const zhMessages: Record<string, string> = Object.fromEntries(
  Object.keys(enMessages).map((key) => [key, key]),
);
zhMessages[jsonParametersKey] = '位置参数: ["value", 42]\n具名参数示例: :id=42, @active=true';

function escapeMessageSyntax(messages: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [key, message.replaceAll('@', "{'@'}")]),
  );
}

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages: {
    'zh-CN': escapeMessageSyntax(zhMessages),
    'en-US': escapeMessageSyntax(enMessages),
    'ja-JP': escapeMessageSyntax(jaMessages),
    'ko-KR': escapeMessageSyntax(koMessages),
    ar: escapeMessageSyntax(arMessages),
  },
});
