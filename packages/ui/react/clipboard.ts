/**
 * Положить текст в буфер обмена; `true` только если браузер реально это сделал. Буфер бывает
 * недоступен молча: нет HTTPS, закрыт настройками, нет разрешения, нет API вовсе. Показывать
 * «Скопировано» вслепую нельзя: человек закроет окно с кодом, которого у него нет, поэтому каждый
 * экран по `false` сам решает, как сказать, что копировать придётся руками.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard === undefined) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
