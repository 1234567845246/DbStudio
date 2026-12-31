import ContextMenu from '@imengyu/vue3-context-menu';
import type { Slot } from 'vue';
import type { ContextMenuTheme } from '../../../shared/app-settings';
import type { ContextMenuInstance, MenuOptions } from '@imengyu/vue3-context-menu';

let selectedTheme: ContextMenuTheme = 'default';
let darkMode = false;

export function updateContextMenuAppearance(theme: ContextMenuTheme, isDark: boolean): void {
  selectedTheme = theme;
  darkMode = isDark;
}

export function showAppContextMenu(
  options: Omit<MenuOptions, 'theme'>,
  customSlots?: Record<string, Slot>,
): ContextMenuInstance {
  return ContextMenu.showContextMenu({
    ...options,
    theme: `${selectedTheme}${darkMode ? ' dark' : ''}`,
  }, customSlots);
}
