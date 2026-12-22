import { Product, PRODUCTS } from './data';
import scrapedRaw from './scrapedDetails.json';

interface ScrapedItem {
  kicker?: string;
  badge?: string;
  gost?: string;
  colorName?: string;
  composition?: string;
  historyHeadline?: string;
  historyText?: string;
  styleText?: string;
  popularity?: string;
  tasteAuthor?: string;
  tasteQuote?: string;
  components?: [string, string][];
  legendTitle?: string;
  legendText?: string;
}

const SCRAPED = scrapedRaw as unknown as Record<string, ScrapedItem>;

export interface ProductDetailData {
  kicker: string;
  badge: string;
  gost: string;
  colorName: string;
  colorLevel: number;
  composition: string;
  historyHeadline: string;
  historyText: string;
  popularity: string;
  styleText: string;
  tasteAuthor: string;
  tasteQuote: string;
  components: [string, string][];
  legendTitle: string;
  legendText: string;
  formats: { label: string; sub: string; product: Product }[];
}

function extractFamilyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/разливн[а-яё]+/gi, '')
    .replace(/№\s*\d+/g, '')
    .replace(/(^|\s)\d+[.,]\d+\s*л\.?(?=\s|$)/gi, ' ')
    .replace(/[«»"'()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getFormatMeta(item: Product): { label: string; sub: string } {
  if (item.container_type === 'glass') {
    return { label: '0,5 л.', sub: 'стекло' };
  }
  if (item.container_type === 'pet') {
    const sub = item.subtitle ?? '';
    const is15 =
      item.category_id === 2 ||
      item.category_id === 6 ||
      item.category_id === 8 ||
      item.category_id === 10 ||
      sub.includes('1,5') ||
      sub.includes('1.5') ||
      item.name.includes('1,5') ||
      item.name.includes('1.5');
    return { label: is15 ? '1,5 л.' : '1,0 л.', sub: 'ПЭТ' };
  }
  return { label: '50 л.', sub: 'КЕГ, розлив' };
}

function findRelatedFormats(p: Product, catalogProducts: Product[]): { label: string; sub: string; product: Product }[] {
  const baseKey = extractFamilyKey(p.name);

  const sameFamily = catalogProducts.filter((item) => {
    if (item.is_alcohol !== p.is_alcohol) return false;
    return baseKey.length > 0 && extractFamilyKey(item.name) === baseKey;
  });

  const result: { label: string; sub: string; product: Product }[] = [];
  const usedFormats = new Set<string>();

  for (const item of [p, ...sameFamily]) {
    const { label, sub } = getFormatMeta(item);
    const dedupeKey = `${item.container_type}:${label}`;
    if (usedFormats.has(dedupeKey)) continue;
    usedFormats.add(dedupeKey);
    result.push({ label, sub, product: item });
  }

  const order = { glass: 0, pet: 1, keg: 2 };
  return result.sort((a, b) => {
    const diff = order[a.product.container_type] - order[b.product.container_type];
    return diff !== 0 ? diff : a.label.localeCompare(b.label, 'ru');
  });
}

function detectColorLevel(colorName: string, p: Product): number {
  const low = colorName.toLowerCase();
  if (low.includes('тёмн') || low.includes('темн') || low.includes('рубин') || p.mood_tags.includes('dark')) return 5;
  if (low.includes('янтар') || low.includes('медн')) return 4;
  if (low.includes('золот') && !low.includes('светл')) return 3;
  if (low.includes('прозрач') || low.includes('кристал')) return 1;
  return 2;
}

export function getProductDetail(p: Product, allProducts: Product[] = PRODUCTS): ProductDetailData {
  const sc = SCRAPED[String(p.id)] || {};
  const formats = findRelatedFormats(p, allProducts);
  const numMatch = p.name.match(/№\d+/);
  const isDark = p.mood_tags.includes('dark');
  const isKvass = p.category_id === 8 || p.category_id === 9;
  const isWater = p.category_id === 10;

  const fallbackColor = isDark
    ? 'Тёмно-рубиновый'
    : isKvass
    ? 'Тёмно-хлебный'
    : isWater
    ? 'Кристально прозрачный'
    : 'Золотистый';

  const colorName = sc.colorName || fallbackColor;
  const badge = sc.badge || (numMatch ? numMatch[0] : p.is_draft ? 'КЕГ' : 'GOLD');
  const legendBadge = sc.badge?.trim() || '';

  const fallbackComponents: [string, string][] = p.is_alcohol
    ? [
        ['Стиль', p.subtitle || 'Фирменный лагер'],
        ['Содержание алкоголя', `${p.abv.toFixed(1).replace('.', ',')}%`],
        ['Экстрактивность нач. сусла', `${p.og}%`],
        ['Солод', isDark ? 'Светлый, карамельный и жжёный солод' : 'Светлый ячменный солод'],
        ['Хмель', 'Жатецкий (Чехия), Наггет (Германия)'],
        ['Калорийность в 100 см3', `${Math.round(p.og * 3.8)} ккал`],
        ['Углеводы в 100 см3', `${(p.og * 0.41).toFixed(1).replace('.', ',')} г.`],
        ['Цвет', colorName],
        ['Срок годности', p.is_draft ? 'КЕГ (30 сут.)' : 'стекло (90 сут.), ПЭТ (60 сут.)'],
      ]
    : [
        ['Категория', p.subtitle || 'Безалкогольный напиток'],
        ['Содержание алкоголя', '0,0%'],
        ['Цвет', colorName],
        ['Срок годности', p.is_draft ? 'КЕГ (30 сут.)' : '180 суток'],
      ];

  return {
    kicker: sc.kicker || (p.is_alcohol ? 'ГОРОДСКАЯ ЛЕГЕНДА' : isKvass ? 'ЖИВОЕ БРОЖЕНИЕ' : 'ЗОЛОТЫЕ СТАНДАРТЫ'),
    badge,
    gost: sc.gost || (p.is_alcohol ? 'ГОСТ 31711-2012' : isKvass ? 'ГОСТ 31494-2012' : 'ГОСТ 28188-2014'),
    colorName,
    colorLevel: detectColorLevel(colorName, p),
    composition:
      sc.composition ||
      (p.is_alcohol
        ? 'ВОДА ОЧИЩЕННАЯ, СОЛОД ПИВОВАРЕННЫЙ ЯЧМЕННЫЙ СВЕТЛЫЙ, ХМЕЛЬ ГРАНУЛИРОВАННЫЙ. СОВЕСТЬ ПИВОВАРА.'
        : 'ВОДА АРТЕЗИАНСКАЯ ПОДГОТОВЛЕННАЯ, САХАР, НАТУРАЛЬНЫЕ КОМПОНЕНТЫ.'),
    historyHeadline: sc.historyHeadline || 'Хит вне времени',
    historyText: sc.historyText || p.description,
    popularity: sc.popularity || `№${(p.id % 5) + 1}`,
    styleText: sc.styleText || p.description,
    tasteAuthor: sc.tasteAuthor || 'СТАРШИЙ ТЕХНОЛОГ',
    tasteQuote: sc.tasteQuote || p.description.toUpperCase(),
    components: sc.components && sc.components.length >= 3 ? sc.components : fallbackComponents,
    legendTitle: sc.legendTitle || (legendBadge ? `ГОРОДСКАЯ ${legendBadge} ЛЕГЕНДА` : 'ГОРОДСКАЯ ЛЕГЕНДА'),
    legendText:
      sc.legendText ||
      `«${p.name}» варится на Кемеровском пивоваренном заводе «Золотая Сова» с 1972 года по традиционным рецептурам.`,
    formats,
  };
}
