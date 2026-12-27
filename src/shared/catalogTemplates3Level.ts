import {
  STORE_TYPES,
  getCategoriesForStoreType,
  getTemplatesForStoreType,
} from './catalogData.ts';

export type SectorTemplateKey = string;

export interface CatalogTemplateItem {
  name: string;
  emoji: string;
  unit: string;
  description?: string;
}

export interface CatalogTemplateGroup {
  key: string;
  name: string;
  emoji: string;
  imageUrl?: string;
  items: CatalogTemplateItem[];
}

export interface CatalogTemplateSection {
  key: string;
  name: string;
  emoji: string;
  imageUrl?: string;
  groups: CatalogTemplateGroup[];
}

export interface SectorTemplateDefinition {
  key: SectorTemplateKey;
  label: string;
  emoji: string;
  summary: string;
  sections: CatalogTemplateSection[];
}

/** Built dynamically from catalogData.ts (single source of truth for all 11 global store types) */
export const FIVE_SECTOR_TEMPLATES: SectorTemplateDefinition[] = STORE_TYPES.map((st) => {
  const cats = getCategoriesForStoreType(st.key);
  const tpls = getTemplatesForStoreType(st.key);
  return {
    key: st.key,
    label: st.label,
    emoji: st.emoji,
    summary: `${cats.map((c) => c.name).join('، ')} — جاهزة بدون سعر`,
    sections: [
      {
        key: `${st.key}_main`,
        name: st.label,
        emoji: st.emoji,
        imageUrl: cats[0]?.imageUrl || '',
        groups: cats.map((cat) => ({
          key: cat.key,
          name: cat.name,
          emoji: cat.emoji,
          imageUrl: cat.imageUrl,
          items: tpls
            .filter((t) => t.categoryKey === cat.key)
            .map((t) => ({
              name: t.name,
              emoji: t.emoji,
              unit: t.unit,
              description: t.description,
            })),
        })),
      },
    ],
  };
});

export function getSectorTemplate(sectorKey: string): SectorTemplateDefinition | undefined {
  return FIVE_SECTOR_TEMPLATES.find((s) => s.key === sectorKey);
}
