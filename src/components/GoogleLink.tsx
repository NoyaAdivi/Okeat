'use client';

import { googleUrl } from '@/lib/text';
import { useL } from './LangProvider';

/** A Google search for a place, by its name and address, in a new tab. For checking that it exists and is what it says. */
export default function GoogleLink({ name, address }: { name: string; address?: string | null }) {
  const L = useL();
  if (!name?.trim()) return null;
  return (
    <a className="chip-act" href={googleUrl(name, address)} target="_blank" rel="noopener noreferrer" aria-label={L(`חיפוש ${name} בגוגל (נפתח בלשונית חדשה)`, `Search ${name} on Google (opens a new tab)`)}>
      <span aria-hidden="true">🔎</span> {L('גוגל', 'Google')}
    </a>
  );
}
