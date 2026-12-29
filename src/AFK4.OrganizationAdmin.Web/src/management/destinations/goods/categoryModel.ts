import type { PosProductCategoryDto, PosProductDto } from '@afk4/contracts';

export interface CategoryOption {
  categoryId: string;
  label: string;
  /** Скрытая категория не предлагается на стойке и в магазине оболочки вместе со своими товарами. */
  isActive: boolean;
}

/**
 * Список категорий для выбора.
 *
 * Главный источник — сам справочник категорий филиала. Товары остаются запасным: если у товара
 * стоит категория, которой в справочнике нет, скрыть такой товар из выбора хуже, чем показать его
 * категорию под заглушкой. Заведённые в этом же окне называют себя сами, пока справочник не
 * перечитан: иначе вместо названия встала бы заглушка.
 *
 * Раньше справочника не существовало вовсе, и весь список собирался из товаров: категория без
 * единого товара пропадала после перезагрузки, а имя показывалось как «категория 3f2a91c4».
 */
export function deriveCategoryOptions(
  categories: readonly Pick<PosProductCategoryDto, 'categoryId' | 'name' | 'isActive'>[],
  products: readonly Pick<PosProductDto, 'categoryId'>[],
  sessionCategories: readonly CategoryOption[],
  unknownPrefix: string
): CategoryOption[] {
  const options = new Map<string, CategoryOption>();
  // Справочник приходит уже в своём порядке (sortOrder на сервере), и пересортировка здесь его бы потеряла.
  for (const category of categories) {
    const { categoryId } = category;
    if (!categoryId) continue;
    options.set(categoryId, {
      categoryId,
      label: category.name || `${unknownPrefix} ${categoryId.slice(0, 8)}`,
      isActive: category.isActive
    });
  }
  const inDirectory = new Set(options.keys());
  for (const product of products) {
    const { categoryId } = product;
    if (!categoryId || options.has(categoryId)) continue;
    // Категория, известная только по товару, считается видимой: скрыть её за отсутствие в
    // справочнике значило бы придумать решение, которого никто не принимал.
    options.set(categoryId, {
      categoryId,
      // Имени категории у товара нет — сервер отдаёт только `categoryId`, поэтому заглушка тут
      // не запасной вариант, а единственный.
      label: `${unknownPrefix} ${categoryId.slice(0, 8)}`,
      isActive: true
    });
  }
  // Только что названная категория важнее заглушки, собранной по товару.
  for (const category of sessionCategories) {
    if (category.categoryId && !inDirectory.has(category.categoryId)) options.set(category.categoryId, category);
  }
  return [...options.values()];
}
