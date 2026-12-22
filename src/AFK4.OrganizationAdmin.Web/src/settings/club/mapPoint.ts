/**
 * Точка клуба на карте из того, что владелец умеет скопировать: ссылка из Google Maps, Яндекс
 * Карт или 2ГИС, либо два числа через запятую. Широту и долготу руками почти никто не знает,
 * а ссылку «Поделиться» найдёт любой. Возвращает null, если точки в тексте нет.
 *
 * Порядок чисел у сервисов разный: Google и голые числа пишут «широта, долгота», Яндекс (ll, pt)
 * и 2ГИС (m) пишут «долгота, широта».
 */
export interface MapPoint { latitude: number; longitude: number }

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';

function valid(latitude: number, longitude: number): MapPoint | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function parseMapPoint(input: string): MapPoint | null {
  const text = decodeURIComponentSafe(input.trim());
  if (text === '') return null;

  // Google: …/@38.5598,68.7870,17z  или  …!3d38.5598!4d68.7870  или  ?q=38.5598,68.7870
  const googleData = text.match(new RegExp(`!3d${NUM}!4d${NUM}`));
  if (googleData) return valid(Number(googleData[1]), Number(googleData[2]));
  const googleAt = text.match(new RegExp(`@${NUM},\\s*${NUM}`));
  if (googleAt) return valid(Number(googleAt[1]), Number(googleAt[2]));
  const googleQuery = text.match(new RegExp(`[?&](?:q|query|ll|destination)=${NUM},\\s*${NUM}`));
  if (googleQuery && !/yandex|2gis/i.test(text)) return valid(Number(googleQuery[1]), Number(googleQuery[2]));

  // Яндекс: ?ll=68.7870,38.5598  или  pt=68.7870,38.5598 (долгота первой)
  if (/yandex/i.test(text)) {
    const yandex = text.match(new RegExp(`[?&](?:pt|ll)=${NUM},\\s*${NUM}`));
    if (yandex) return valid(Number(yandex[2]), Number(yandex[1]));
  }

  // 2ГИС: ?m=68.7870,38.5598/16  или  …/geo/…/68.7870,38.5598 (долгота первой)
  if (/2gis/i.test(text)) {
    const gis = text.match(new RegExp(`[?&/]m=${NUM},\\s*${NUM}`)) ?? text.match(new RegExp(`/${NUM},${NUM}(?:[/?#]|$)`));
    if (gis) return valid(Number(gis[2]), Number(gis[1]));
  }

  // Два числа: «38.5598, 68.7870» (как показывает Google по долгому нажатию на карте)
  const plain = text.match(new RegExp(`^${NUM}\\s*[,;\\s]\\s*${NUM}$`));
  if (plain) return valid(Number(plain[1]), Number(plain[2]));
  return null;
}

function decodeURIComponentSafe(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}
