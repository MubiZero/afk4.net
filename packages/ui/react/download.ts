/** Отдать браузеру `Blob` как скачанный файл. Ссылку добавляем в документ на время клика: без этого
 * Firefox не запускает скачивание, а убираем и освобождаем адрес даже если клик бросил ошибку. */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}

const BYTE_ORDER_MARK = '﻿';

/**
 * Скачать текст файлом. У `.csv` в начало ставится метка порядка байтов: без неё Excel читает
 * файл в однобайтовой кодировке и русские и таджикские буквы превращаются в кракозябры. Если
 * метка в тексте уже есть (её мог отдать сервер), второй не добавляем.
 */
export function downloadTextFile(fileName: string, contents: string, mimeType = 'text/plain;charset=utf-8'): void {
  const needsMark = fileName.toLowerCase().endsWith('.csv') && !contents.startsWith(BYTE_ORDER_MARK);
  downloadBlob(fileName, new Blob([needsMark ? BYTE_ORDER_MARK + contents : contents], { type: mimeType }));
}
