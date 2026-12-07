import type { MessageKey } from '@afk4/i18n';

// Образцы цвета клуба. Цвет выбирают один раз при установке (мастер) и меняют потом в Панели, и
// два разных набора означали бы, что выбранное при установке в настройках не найти. Палитра
// задана списком, а не свободным вводом: на первом шаге важнее быстро выбрать читаемый цвет.
export const BRAND_COLORS = ['#C8FF00', '#FF3B30', '#FF9F0A', '#30D158', '#0A84FF', '#BF5AF2', '#FF375F', '#64D2FF'];

// Названия для тех, кто не видит образцы: диктор читал сам код — «решётка це восемь эф эф ноль
// ноль», — и выбрать по нему было невозможно.
export const BRAND_COLOR_LABEL_KEYS: Record<string, MessageKey> = {
  '#C8FF00': 'setup.wizard.branding.color.lime',
  '#FF3B30': 'setup.wizard.branding.color.red',
  '#FF9F0A': 'setup.wizard.branding.color.orange',
  '#30D158': 'setup.wizard.branding.color.green',
  '#0A84FF': 'setup.wizard.branding.color.blue',
  '#BF5AF2': 'setup.wizard.branding.color.purple',
  '#FF375F': 'setup.wizard.branding.color.pink',
  '#64D2FF': 'setup.wizard.branding.color.sky'
};
