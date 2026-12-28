import { BusinessProfile } from '@/types/common';

export function pluralizeTerm(term: string): string {
  const trimmed = term.trim();
  if (!trimmed) return '';
  if (/[^aeiou]y$/i.test(trimmed)) {
    return `${trimmed.slice(0, -1)}ies`;
  }
  if (/(?:s|x|z|ch|sh)$/i.test(trimmed)) {
    return `${trimmed}es`;
  }
  return `${trimmed}s`;
}

export function getTerminology(businessProfile?: Partial<BusinessProfile>) {
  const assetSingular = businessProfile?.assetLabel?.trim() || 'Asset';
  const workCategorySingular = businessProfile?.workCategoryLabel?.trim() || 'Work Category';
  return {
    assetSingular,
    assetPlural: pluralizeTerm(assetSingular),
    workCategorySingular,
    workCategoryPlural: pluralizeTerm(workCategorySingular),
  };
}
