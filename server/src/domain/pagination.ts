export type Page<T> = {
  items: T[];
  total: number;
  totalPages: number;
  page: number;
};

export function paginateRecords<T>(items: T[], page = 1, perPage = 20): Page<T> {
  const current = Math.max(1, page);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const bounded = Math.min(current, totalPages);
  const start = (bounded - 1) * perPage;
  return {
    items: items.slice(start, start + perPage),
    total,
    totalPages,
    page: bounded,
  };
}
