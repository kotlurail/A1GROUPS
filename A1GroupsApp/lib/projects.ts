export function projectName(value?: string) {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

type Expense = {
  type: string; venue: string; project?: string; date: string;
  amount: number; status: string; category: string;
};

export function projectKey(venue: string, name: string) {
  return JSON.stringify([venue, projectName(name).toLowerCase()]);
}

export function groupProjects<T extends Expense>(transactions: T[], getName: (tx: T) => string | undefined = tx => tx.project) {
  const groups = new Map<string, {
    key: string; name: string; venue: string; entries: T[];
    paid: number; pending: number; categories: Map<string, number>;
  }>();
  for (const tx of transactions) {
    const name = projectName(getName(tx));
    if (tx.type !== 'expense' || !name) continue;
    const key = projectKey(tx.venue, name);
    let group = groups.get(key);
    if (!group) {
      group = { key, name, venue: tx.venue, entries: [], paid: 0, pending: 0, categories: new Map() };
      groups.set(key, group);
    }
    group.entries.push(tx);
    const paise = Math.round(tx.amount * 100);
    if (tx.status === 'pending') group.pending += paise;
    if (tx.status === 'completed') {
      group.paid += paise;
      group.categories.set(tx.category, (group.categories.get(tx.category) ?? 0) + paise);
    }
  }
  for (const group of groups.values()) {
    group.entries.sort((a,b) => b.date.localeCompare(a.date));
  }
  return [...groups.values()].sort((a,b) => b.entries[0].date.localeCompare(a.entries[0].date));
}

// Replace only the first matching row with a summary, retaining the list's sort order.
export function projectRows<T extends Expense>(transactions: T[], getName: (tx: T) => string | undefined) {
  const groups = groupProjects(transactions, getName);
  const byEntry = new Map<T, typeof groups[number]>();
  for (const group of groups) {
    for (const entry of group.entries) byEntry.set(entry, group);
  }
  const seen = new Set<string>();
  const rows: ({ item: T } | { group: typeof groups[number] })[] = [];
  for (const item of transactions) {
    const group = byEntry.get(item);
    if (!group) rows.push({ item });
    else if (!seen.has(group.key)) {
      rows.push({ group });
      seen.add(group.key);
    }
  }
  return rows;
}
