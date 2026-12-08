// Побочная часть экрана, которая грузится рядом с главной (справочник категорий рядом с остатками,
// профиль филиала рядом со списком): её отказ не должен стирать главное, поэтому он едет в данных,
// а не в ошибке загрузки. Главная часть при отказе по-прежнему роняет загрузку целиком.
export type Side<T> = { ok: true; value: T } | { ok: false; failure: unknown };

export function side<T>(request: Promise<T>): Promise<Side<T>> {
  return request.then(
    (value): Side<T> => ({ ok: true, value }),
    (failure: unknown): Side<T> => ({ ok: false, failure })
  );
}
